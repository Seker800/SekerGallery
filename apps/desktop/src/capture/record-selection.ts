import { recordingSettings, recordingMimeType, type RecordingQuality } from './recording-quality';
import type { CaptureBridge } from '../shared/capture-bridge';
import type { Region } from '../shared/capture-pixels';

export async function waitForRecorderStop(
  recorder: MediaRecorder,
  source: MediaStream,
  bridge: CaptureBridge,
  ready: () => Promise<void>,
  maxPendingBytes = Number.POSITIVE_INFINITY,
) {
  let pending = Promise.resolve();
  let pendingBytes = 0;
  let slowDisk = false;
  let stopRequested = false;
  let encoderError: Error | undefined;
  const stop = () => {
    stopRequested = true;
    if (recorder.state !== 'inactive') recorder.stop();
  };
  const unsubscribe = bridge.onStop(stop);
  const tracks = source.getVideoTracks();
  for (const track of tracks) track.addEventListener('ended', stop, { once: true });
  try {
    await ready();
    if (tracks.some((track) => track.readyState === 'ended')) {
      throw new Error('屏幕共享已结束。');
    }
    await new Promise<void>((resolve, reject) => {
      recorder.ondataavailable = ({ data }) => {
        if (!data.size) return;
        // Each queued chunk is written in capture order before finalizing the file.
        pendingBytes += data.size;
        pending = pending.then(async () => {
          try {
            await bridge.recordChunk(await data.arrayBuffer());
          } finally {
            pendingBytes -= data.size;
          }
        });
        if (pendingBytes >= maxPendingBytes) {
          slowDisk = true;
          stop();
        }
        void pending.catch(() => stop());
      };
      recorder.onerror = () => {
        encoderError = new Error('录屏编码失败。');
        stop();
      };
      recorder.onstop = () => {
        void pending.then(() => (encoderError ? reject(encoderError) : resolve()), reject);
      };
      recorder.start(1000);
      if (stopRequested) stop();
    });
    return slowDisk;
  } finally {
    unsubscribe();
    for (const track of tracks) track.removeEventListener('ended', stop);
  }
}

function waitForCompositedFrame(video: HTMLVideoElement) {
  return new Promise<void>((resolve) => {
    let callback = video.requestVideoFrameCallback(() => {
      callback = video.requestVideoFrameCallback(() => {
        clearTimeout(fallback);
        resolve();
      });
    });
    // A static desktop can stop delivering frames until there is screen damage.
    const callbackTimeoutMs = 350;
    const fallback = setTimeout(() => {
      video.cancelVideoFrameCallback(callback);
      resolve();
    }, callbackTimeoutMs);
  });
}

export async function recordSelection(
  bridge: CaptureBridge,
  region: Region,
  pixelWidth: number,
  pixelHeight: number,
  maxPendingBytes: number,
  systemAudio: boolean,
  microphone: boolean,
  quality: RecordingQuality,
) {
  const audio = systemAudio || microphone;
  // Only pad the right and bottom edges. Never rescale a selected pixel grid.
  const width = region.width + (region.width % 2);
  const height = region.height + (region.height % 2);
  const target = recordingSettings(quality, width, height);
  const { frameRate } = target;
  const mimeType = await recordingMimeType(
    audio,
    (type) => MediaRecorder.isTypeSupported(type),
    async (codec) =>
      typeof VideoEncoder !== 'undefined' &&
      !!(
        await VideoEncoder.isConfigSupported({
          codec,
          width,
          height,
          framerate: frameRate,
          bitrate: target.videoBitsPerSecond,
          hardwareAcceleration: 'prefer-hardware',
        })
      ).supported,
  );
  if (!mimeType) throw new Error('此电脑无法编码 MP4 录屏。');
  let source: MediaStream | undefined;
  let mic: MediaStream | undefined;
  let output: MediaStream | undefined;
  let audioContext: AudioContext | undefined;
  let frameCallback: number | undefined;
  const video = document.createElement('video');
  video.muted = true;
  await bridge.startRecording(mimeType, systemAudio, microphone, region);
  try {
    source = await navigator.mediaDevices.getDisplayMedia({
      video: {
        width: { ideal: pixelWidth },
        height: { ideal: pixelHeight },
        frameRate: { ideal: frameRate, max: frameRate },
      },
      // Chromium can duplicate a mono downmix across both channels with echo cancellation.
      audio: systemAudio ? { channelCount: { ideal: 2 }, echoCancellation: false } : false,
    });
    if (systemAudio && !source.getAudioTracks().some((track) => track.readyState === 'live'))
      throw new Error('没有取得电脑声音，请检查系统录音权限。');
    if (microphone) mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    video.srcObject = source;
    await video.play();
    const fullScreen =
      region.x === 0 &&
      region.y === 0 &&
      region.width === pixelWidth &&
      region.height === pixelHeight &&
      video.videoWidth === pixelWidth &&
      video.videoHeight === pixelHeight &&
      pixelWidth % 2 === 0 &&
      pixelHeight % 2 === 0;
    let draw: (() => void) | undefined;
    if (fullScreen) {
      output = new MediaStream(source.getVideoTracks());
    } else {
      const canvas = document.createElement('canvas');
      // H.264 encoders generally require even dimensions.
      canvas.width = width;
      canvas.height = height;
      const drawing = canvas.getContext('2d')!;
      output = canvas.captureStream(0);
      const track = output.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
      draw = () => {
        const scaleX = video.videoWidth / pixelWidth;
        const scaleY = video.videoHeight / pixelHeight;
        drawing.drawImage(
          video,
          region.x * scaleX,
          region.y * scaleY,
          region.width * scaleX,
          region.height * scaleY,
          0,
          0,
          region.width,
          region.height,
        );
        track.requestFrame();
        frameCallback = video.requestVideoFrameCallback(draw!);
      };
    }
    const audioInputs = [source, mic].flatMap((input) => input?.getAudioTracks() ?? []);
    if (audioInputs.length === 1) output.addTrack(audioInputs[0]!);
    else if (audioInputs.length > 1) {
      audioContext = new AudioContext();
      const destination = audioContext.createMediaStreamDestination();
      for (const track of audioInputs)
        audioContext.createMediaStreamSource(new MediaStream([track])).connect(destination);
      for (const track of destination.stream.getAudioTracks()) output.addTrack(track);
      await audioContext.resume();
    }
    const track = output.getVideoTracks()[0]!;
    track.contentHint = 'detail';
    const { videoBitsPerSecond } = recordingSettings(
      quality,
      width,
      height,
      source.getVideoTracks()[0]!.getSettings().frameRate,
    );
    const recorder = new MediaRecorder(output, { mimeType, videoBitsPerSecond });
    const slowDisk = await waitForRecorderStop(
      recorder,
      source,
      bridge,
      async () => {
        await bridge.hideRecording();
        await waitForCompositedFrame(video);
        draw?.();
      },
      maxPendingBytes,
    );
    await bridge.finishRecording(slowDisk);
  } catch (error) {
    await bridge.abortRecording().catch(() => undefined);
    throw error;
  } finally {
    if (frameCallback !== undefined) video.cancelVideoFrameCallback(frameCallback);
    for (const stream of [source, mic, output])
      for (const track of stream?.getTracks() ?? []) track.stop();
    video.srcObject = null;
    await audioContext?.close();
  }
}

import type { CaptureBridge } from '../shared/capture-bridge';
import type { Region } from '../shared/capture-pixels';

function waitForRecorderStop(recorder: MediaRecorder, source: MediaStream, bridge: CaptureBridge) {
  return new Promise<void>((resolve, reject) => {
    let pending = Promise.resolve();
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop();
    };
    bridge.onStop(stop);
    for (const track of source.getVideoTracks())
      track.addEventListener('ended', stop, { once: true });
    recorder.ondataavailable = ({ data }) => {
      if (!data.size) return;
      // Each queued chunk is written in capture order before finalizing the file.
      pending = pending.then(async () => bridge.recordChunk(await data.arrayBuffer()));
      void pending.catch(() => stop());
    };
    recorder.onerror = () => reject(new Error('录屏编码失败。'));
    recorder.onstop = () => {
      void pending.then(resolve, reject);
    };
    recorder.start(1000);
  });
}

export async function recordSelection(
  bridge: CaptureBridge,
  region: Region,
  pixelWidth: number,
  pixelHeight: number,
  systemAudio: boolean,
  microphone: boolean,
) {
  const audio = systemAudio || microphone;
  const mp4 = audio ? 'video/mp4;codecs=avc1.42001f,mp4a.40.2' : 'video/mp4;codecs=avc1.42001f';
  const mimeType = [mp4, 'video/mp4'].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('此电脑无法编码 MP4 录屏。');
  let source: MediaStream | undefined;
  let mic: MediaStream | undefined;
  let output: MediaStream | undefined;
  let audioContext: AudioContext | undefined;
  let frames: ReturnType<typeof setInterval> | undefined;
  const video = document.createElement('video');
  video.muted = true;
  await bridge.startRecording(mimeType, systemAudio, microphone);
  try {
    source = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30 },
      audio: systemAudio,
    });
    if (systemAudio && !source.getAudioTracks().some((track) => track.readyState === 'live'))
      throw new Error('没有取得电脑声音，请检查系统录音权限。');
    if (microphone) mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    video.srcObject = source;
    await video.play();
    const canvas = document.createElement('canvas');
    // H.264 encoders generally require even dimensions. Pad at most one pixel at each edge.
    canvas.width = region.width + (region.width % 2);
    canvas.height = region.height + (region.height % 2);
    const drawing = canvas.getContext('2d')!;
    const scaleX = video.videoWidth / pixelWidth;
    const scaleY = video.videoHeight / pixelHeight;
    const draw = () =>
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
    output = canvas.captureStream(30);
    if (audio) {
      audioContext = new AudioContext();
      const destination = audioContext.createMediaStreamDestination();
      for (const input of [source, mic]) {
        if (input?.getAudioTracks().length)
          audioContext.createMediaStreamSource(input).connect(destination);
      }
      for (const track of destination.stream.getAudioTracks()) output.addTrack(track);
      await audioContext.resume();
    }
    const recorder = new MediaRecorder(output, { mimeType });
    await bridge.hideRecording();
    draw();
    frames = setInterval(draw, 1000 / 30);
    await waitForRecorderStop(recorder, source, bridge);
    await bridge.finishRecording();
  } catch (error) {
    await bridge.abortRecording().catch(() => undefined);
    throw error;
  } finally {
    clearInterval(frames);
    for (const stream of [source, mic, output])
      for (const track of stream?.getTracks() ?? []) track.stop();
    video.srcObject = null;
    await audioContext?.close();
  }
}

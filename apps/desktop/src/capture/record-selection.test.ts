import { expect, it, vi } from 'vitest';
import { recordSelection, waitForRecorderStop } from './record-selection';
import type { CaptureBridge } from '../shared/capture-bridge';

it('accepts stop during startup and waits for the final chunk before finalizing', async () => {
  let sendStop: () => void = () => undefined;
  let acknowledgeChunk: () => void = () => undefined;
  const chunk = new Promise<void>((resolve) => {
    acknowledgeChunk = resolve;
  });
  const unsubscribe = vi.fn();
  const recordChunk = vi.fn(() => chunk);
  const bridge = {
    onStop: (callback: () => void) => {
      sendStop = callback;
      return unsubscribe;
    },
    recordChunk,
  } as unknown as CaptureBridge;

  const recorder = {
    state: 'inactive',
    ondataavailable: (_event: { data: Blob }) => {},
    onstop: () => {},
    start() {
      this.state = 'recording';
    },
    stop() {
      this.state = 'inactive';
      this.ondataavailable({ data: new Blob(['mp4']) });
      this.onstop();
    },
  };
  const finalize = vi.fn();
  const stopped = waitForRecorderStop(
    recorder as unknown as MediaRecorder,
    { getVideoTracks: () => [] } as unknown as MediaStream,
    bridge,
    async () => sendStop(),
  ).then(finalize);

  await vi.waitFor(() => expect(recordChunk).toHaveBeenCalledOnce());
  expect(finalize).not.toHaveBeenCalled();
  acknowledgeChunk();
  await stopped;
  expect(finalize).toHaveBeenCalledOnce();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('stops accepting new media at the disk backlog and drains the already encoded fragments', async () => {
  let resumeDisk: () => void = () => undefined;
  const disk = new Promise<void>((resolve) => {
    resumeDisk = resolve;
  });
  const write = vi.fn(async () => disk);
  const bridge = { onStop: () => () => undefined, recordChunk: write } as unknown as CaptureBridge;
  const recorder = {
    state: 'inactive',
    ondataavailable: (_event: { data: Blob }) => {},
    onstop: () => {},
    start() {
      this.state = 'recording';
      this.ondataavailable({ data: new Blob(['first']) });
      this.ondataavailable({ data: new Blob(['second']) });
    },
    stop() {
      this.state = 'inactive';
      this.ondataavailable({ data: new Blob(['last']) });
      this.onstop();
    },
  };
  const done = waitForRecorderStop(
    recorder as unknown as MediaRecorder,
    { getVideoTracks: () => [] } as unknown as MediaStream,
    bridge,
    async () => undefined,
    10,
  );
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
  expect(recorder.state).toBe('inactive');
  resumeDisk();
  await expect(done).resolves.toBe(true);
  expect(write).toHaveBeenCalledTimes(3);
});

it.each([true, false])('requests stereo only for enabled system audio (%s)', async (enabled) => {
  const getDisplayMedia = vi.fn().mockRejectedValue(new Error('cancelled'));
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia } });
  vi.stubGlobal('MediaRecorder', { isTypeSupported: () => true });
  vi.stubGlobal('document', { createElement: () => ({}) });
  const bridge = {
    startRecording: vi.fn(),
    abortRecording: async () => {},
  } as unknown as CaptureBridge;
  try {
    const region = { x: 0, y: 0, width: 640, height: 480 };
    await expect(
      recordSelection(bridge, region, 640, 480, 1024, enabled, false, 'high'),
    ).rejects.toThrow('cancelled');
    expect(getDisplayMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        audio: enabled ? { channelCount: { ideal: 2 }, echoCancellation: false } : false,
      }),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

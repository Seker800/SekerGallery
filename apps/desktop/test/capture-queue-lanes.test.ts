import { expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CaptureQueue } from '../src/main/capture-queue';
import { uploadCapture } from '../src/main/capture-upload';

vi.mock(import('../src/main/capture-upload'), async (original) => ({
  ...(await original()),
  uploadCapture: vi.fn(),
}));

it('delivers an image while a video upload is still waiting on the network', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'capture-lanes-test-'));
  const identity = { deploymentId: 'deployment', ownerId: 'owner' };
  const queue = new CaptureQueue(
    dir,
    async () => ({ identity, origin: 'http://localhost', cookie: 'test' }),
    () => {},
  );
  let resume: () => void = () => undefined;
  const waiting = new Promise<void>((resolve) => {
    resume = resolve;
  });
  vi.mocked(uploadCapture).mockImplementation(async (_path, job) => {
    if (job.mimeType === 'video/mp4') await waiting;
    return { assetId: 'published-asset' };
  });
  try {
    const movie = await queue.create({ identity }, 'video/mp4');
    await movie.append(Buffer.of(1));
    await movie.finish();
    await vi.waitFor(() => expect(uploadCapture).toHaveBeenCalledTimes(1));
    const shot = await queue.create({ identity }, 'image/png');
    await shot.append(Buffer.of(2));
    await shot.finish();
    await vi.waitFor(() => expect(uploadCapture).toHaveBeenCalledTimes(2));
    expect(vi.mocked(uploadCapture).mock.calls[1]?.[1].mimeType).toBe('image/png');
  } finally {
    queue.stop();
    resume();
    await rm(dir, { recursive: true });
  }
});

it('checks early, backs off pending receipts, and keeps the error cooldown', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'capture-receipts-test-'));
  const identity = { deploymentId: 'deployment', ownerId: 'owner' };
  const queue = new CaptureQueue(
    dir,
    async () => ({ identity, origin: 'http://localhost', cookie: 'test' }),
    () => {},
  );
  const upload = vi.mocked(uploadCapture).mockReset().mockResolvedValue('pending');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  try {
    const shot = await queue.create({ identity }, 'image/png');
    await shot.append(Buffer.of(2));
    await shot.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(upload).toHaveBeenCalledTimes(1);
    for (const delay of [1000, 2000, 4000, 8000, 15000, 15000, 60000, 1000]) {
      const count = upload.mock.calls.length;
      if (count === 6) upload.mockRejectedValueOnce(new Error('offline'));
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(upload).toHaveBeenCalledTimes(count);
      await vi.advanceTimersByTimeAsync(1);
      expect(upload).toHaveBeenCalledTimes(count + 1);
    }
    queue.stop();
    await vi.advanceTimersByTimeAsync(60000);
    expect(upload).toHaveBeenCalledTimes(9);
  } finally {
    queue.stop();
    vi.useRealTimers();
    await rm(dir, { recursive: true });
  }
});

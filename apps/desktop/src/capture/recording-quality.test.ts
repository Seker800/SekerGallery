import { expect, it, vi } from 'vitest';
import { recordingQuality, recordingSettings, recordingMimeType } from './recording-quality';

it('scales the recording budget with output area and the delivered frame rate', () => {
  const high = recordingSettings('high', 3440, 1440);
  expect(high.frameRate).toBe(60);
  expect(high.videoBitsPerSecond).toBeGreaterThan(30_000_000);
  expect(recordingSettings('original', 3440, 1440).videoBitsPerSecond).toBeGreaterThan(
    high.videoBitsPerSecond,
  );
  expect(recordingSettings('compact', 3440, 1440).frameRate).toBe(30);
  expect(recordingSettings('high', 3440, 1440, 30).videoBitsPerSecond).toBeLessThan(
    high.videoBitsPerSecond,
  );
  expect(recordingSettings('high', 1280, 720).videoBitsPerSecond).toBeLessThan(
    high.videoBitsPerSecond,
  );
  expect(recordingQuality('unknown')).toBe('high');
});
it('prefers accelerated H.264 profiles and only requests AAC with audio', async () => {
  const accelerate = vi.fn(async (codec: string) => codec === 'avc1.4d0034');
  expect(await recordingMimeType(true, () => true, accelerate)).toBe(
    'video/mp4;codecs=avc1.4d0034,mp4a.40.2',
  );
  expect(
    await recordingMimeType(
      false,
      () => true,
      async () => true,
    ),
  ).toBe('video/mp4;codecs=avc1.640034');
});
it('keeps compatible software encoders when acceleration probes fail', async () => {
  const unavailable = async () => {
    throw new Error('unsupported');
  };
  expect(await recordingMimeType(false, () => true, unavailable)).toBe(
    'video/mp4;codecs=avc1.640034',
  );
  expect(await recordingMimeType(false, (mime) => mime === 'video/mp4', unavailable)).toBe(
    'video/mp4',
  );
  expect(await recordingMimeType(false, () => false, unavailable)).toBeUndefined();
});

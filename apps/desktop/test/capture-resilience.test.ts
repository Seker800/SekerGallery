import { expect, it } from 'vitest';
import { decodeCaptureBitmap } from '../src/shared/capture-bitmap';
import { completeRecordingBytes } from '../src/main/recording-recovery';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

it('converts a captured native bitmap in place without PNG encoding', () => {
  const bytes = Uint8Array.of(5, 10, 200, 255, 0, 122, 9, 255);
  expect(Array.from(decodeCaptureBitmap(bytes))).toEqual([200, 10, 5, 255, 9, 122, 0, 255]);
});

it('keeps complete fragmented MP4 data and excludes an interrupted trailing fragment', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'capture-recovery-test-'));
  const file = path.join(dir, 'recording.partial');
  const box = (name: string, payload = Buffer.of(1, 2)) => {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(8 + payload.length);
    header.write(name, 4, 'ascii');
    return Buffer.concat([header, payload]);
  };
  try {
    const complete = Buffer.concat([box('ftyp'), box('moov'), box('moof'), box('mdat')]);
    await writeFile(file, Buffer.concat([complete, box('moof'), box('mdat').subarray(0, 9)]));
    expect(await completeRecordingBytes(file)).toBe(complete.length);
    await writeFile(file, Buffer.concat([box('ftyp'), box('moov'), box('mdat')]));
    expect(await completeRecordingBytes(file)).toBe(0);
  } finally {
    await rm(dir, { recursive: true });
  }
});

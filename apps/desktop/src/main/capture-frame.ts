import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Region } from '../shared/capture-pixels';

const run = promisify(execFile);
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// The macOS desktop thumbnail contains display RGB without its ICC profile.
// Request a ColorSync-tagged still using global screen points, including negative origins.
// Read pixel dimensions from IHDR so Retina scale never gets applied twice.
export async function captureMacFrame({ x, y, width, height }: Region) {
  const directory = await mkdtemp(path.join(tmpdir(), 'sekergallery-frame-'));
  const file = path.join(directory, 'screen.png');
  try {
    await run('/usr/sbin/screencapture', [
      '-x',
      `-R${x},${y},${width},${height}`,
      '-t',
      'png',
      file,
    ]);
    const bytes = await readFile(file);
    if (
      bytes.length < 24 ||
      !bytes.subarray(0, 8).equals(pngHeader) ||
      bytes.toString('ascii', 12, 16) !== 'IHDR'
    )
      throw new Error('Invalid screen capture');
    return {
      format: 'png' as const,
      bytes,
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
    };
  } finally {
    await rm(directory, { recursive: true });
  }
}

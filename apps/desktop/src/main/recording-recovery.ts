import { open } from 'node:fs/promises';

export async function completeRecordingBytes(filename: string): Promise<number> {
  const file = await open(filename, 'r');
  try {
    const { size } = await file.stat();
    const header = Buffer.alloc(16);
    let offset = 0;
    let complete = 0;
    let hasMovie = false;
    let awaitingMedia = false;
    while (offset + 8 <= size) {
      if ((await file.read(header, 0, 8, offset)).bytesRead !== 8) break;
      let length = header.readUInt32BE();
      const type = header.toString('ascii', 4, 8);
      let headerBytes = 8;
      if (length === 1) {
        headerBytes = 16;
        if ((await file.read(header, 8, 8, offset + 8)).bytesRead !== 8) break;
        length = Number(header.readBigUInt64BE(8));
      }
      if (!Number.isSafeInteger(length) || length < headerBytes || length > size - offset) break;
      if (offset === 0 && type !== 'ftyp') return 0;
      offset += length;
      if (type === 'moov') hasMovie = true;
      if (type === 'moof') awaitingMedia = hasMovie;
      else if (type === 'mdat' && awaitingMedia) {
        complete = offset;
        awaitingMedia = false;
      }
    }
    return complete;
  } finally {
    await file.close();
  }
}

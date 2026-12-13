export function decodeCaptureBitmap(source: Uint8Array) {
  const buffer = source.buffer;
  if (!(buffer instanceof ArrayBuffer)) throw new Error('无效的截图像素缓冲区。');
  const bytes = new Uint8ClampedArray(buffer, source.byteOffset, source.byteLength);
  // Electron's desktop bitmap stores each opaque pixel as BGRA.
  for (let offset = 0; offset < bytes.length; offset += 4) {
    const blue = bytes[offset]!;
    bytes[offset] = bytes[offset + 2]!;
    bytes[offset + 2] = blue;
  }
  return bytes;
}

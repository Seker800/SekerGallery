import type { CaptureFrame } from '../shared/capture-bridge';
import { decodeCaptureBitmap } from '../shared/capture-bitmap';

export async function paintCaptureFrame(canvas: HTMLCanvasElement, frame: CaptureFrame) {
  const { width, height } = frame;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' })!;
  if (frame.format === 'bgra') {
    canvas.width = width;
    canvas.height = height;
    ctx.putImageData(new ImageData(decodeCaptureBitmap(frame.bytes), width, height), 0, 0);
    return;
  }
  // Let Chromium apply the embedded monitor profile once while drawing to sRGB.
  const image = await createImageBitmap(new Blob([frame.bytes], { type: 'image/png' }));
  try {
    if (image.width !== width || image.height !== height)
      throw new Error('Screen dimensions changed');
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(image, 0, 0);
  } finally {
    image.close();
  }
}

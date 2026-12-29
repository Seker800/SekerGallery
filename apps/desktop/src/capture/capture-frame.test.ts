import { afterEach, expect, it, vi } from 'vitest';
import { paintCaptureFrame } from './capture-frame';

afterEach(() => vi.unstubAllGlobals());
it('lets the PNG decoder read the complete profile and paints one native pixel per canvas pixel', async () => {
  const frame = { format: 'png' as const, width: 200, height: 100, bytes: Uint8Array.of(1, 2, 3) };
  const image = { width: 200, height: 100, close: vi.fn() };
  const decode = vi.fn(async (blob: Blob) => {
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(frame.bytes);
    return image;
  });
  vi.stubGlobal('createImageBitmap', decode);
  const ctx = { drawImage: vi.fn() };
  const getContext = vi.fn(() => ctx);
  const canvas = { getContext } as unknown as HTMLCanvasElement;
  await paintCaptureFrame(canvas, frame);
  expect(getContext).toHaveBeenCalledWith('2d', { colorSpace: 'srgb' });
  expect(decode).toHaveBeenCalledWith(expect.any(Blob));
  expect([canvas.width, canvas.height]).toEqual([200, 100]);
  expect(ctx.drawImage).toHaveBeenCalledWith(image, 0, 0);
  expect(image.close).toHaveBeenCalledOnce();
  await expect(paintCaptureFrame(canvas, { ...frame, width: 100 })).rejects.toThrow();
  expect(ctx.drawImage).toHaveBeenCalledOnce();
  expect(image.close).toHaveBeenCalledTimes(2);
});
it('keeps native BGRA channel ordering on Windows without scaling', async () => {
  vi.stubGlobal(
    'ImageData',
    class {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number,
      ) {}
    },
  );
  const ctx = { putImageData: vi.fn() };
  const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement;
  await paintCaptureFrame(canvas, {
    format: 'bgra',
    width: 1,
    height: 1,
    bytes: Uint8Array.of(25, 51, 204, 255),
  });
  expect(ctx.putImageData).toHaveBeenCalledWith(
    expect.objectContaining({ data: Uint8ClampedArray.of(204, 51, 25, 255) }),
    0,
    0,
  );
});

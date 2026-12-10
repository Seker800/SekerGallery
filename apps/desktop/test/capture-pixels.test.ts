import { describe, expect, it } from 'vitest';
import { captureRegion, strokePixels } from '../src/shared/capture-pixels';

describe('desktop capture pixels', () => {
  it('maps a reverse drag to original pixels at Retina scale', () => {
    expect(captureRegion({ x: 12, y: 9 }, { x: 2, y: 3 }, 100, 80, 200, 160)).toEqual({
      x: 4,
      y: 6,
      width: 20,
      height: 12,
    });
  });

  it('rejects accidentally clicking without a selection', () => {
    const point = { x: 3, y: 4 };
    expect(captureRegion(point, point, 100, 80, 200, 160)).toBeNull();
  });

  it('visits each intervening pixel with an exact brush footprint', () => {
    const stamps: number[][] = [];
    strokePixels({ x: 1, y: 2 }, { x: 4, y: 2 }, 2, (x, y, size) => stamps.push([x, y, size]));
    expect(stamps).toEqual([
      [0, 1, 2],
      [1, 1, 2],
      [2, 1, 2],
      [3, 1, 2],
    ]);
  });
});

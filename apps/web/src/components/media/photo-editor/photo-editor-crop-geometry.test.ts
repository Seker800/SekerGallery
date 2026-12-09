import { expect, it } from 'vitest';
import {
  DEFAULT_PHOTO_EDITS,
  photoCrop,
  FIXED_CROP_RATIOS,
  type PhotoEdits,
} from './photo-editor-model';
import { dragPhotoCrop, type CropHandle } from './photo-editor-crop-geometry';

it('supports XPan 65:24 and its portrait orientation', () => {
  const wide = photoCrop(6500, 2400, { ...DEFAULT_PHOTO_EDITS, cropRatio: '65:24' });
  expect(wide.width / wide.height).toBeCloseTo(65 / 24, 3);
  const tall = photoCrop(2400, 6500, { ...DEFAULT_PHOTO_EDITS, cropRatio: '24:65' });
  expect(tall.width / tall.height).toBeCloseTo(24 / 65, 3);
});

it('free edges change one dimension and corners change both while preserving the opposite anchor', () => {
  const edits: PhotoEdits = { ...DEFAULT_PHOTO_EDITS, cropRatio: 'free' };
  const right = photoCrop(2000, 1200, {
    ...edits,
    ...dragPhotoCrop(2000, 1200, edits, 'e', -500, -500),
  });
  expect([right.x, right.y, right.width, right.height]).toEqual([0, 0, 1500, 1200]);
  const corner = photoCrop(2000, 1200, {
    ...edits,
    ...dragPhotoCrop(2000, 1200, edits, 'nw', 400, 300),
  });
  expect([corner.x, corner.y, corner.width, corner.height]).toEqual([400, 300, 1600, 900]);
});

it('repeated free side drags preserve the untouched dimension without accumulating rounding drift', () => {
  let edits: PhotoEdits = {
    ...DEFAULT_PHOTO_EDITS,
    cropRatio: 'free',
    cropAspect: 2.389,
    cropZoom: 1.37,
  };
  const before = photoCrop(6000, 2696, edits);
  for (let i = 0; i < 30; i++) {
    edits = { ...edits, ...dragPhotoCrop(6000, 2696, edits, 'e', i % 2 ? 37.3 : -37.3, 0) };
    expect(photoCrop(6000, 2696, edits).height).toBe(before.height);
  }
});

it('all handles keep every fixed ratio and quarter-turn inside the photo at drag extremes', () => {
  const handles: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'move'];
  for (const cropRatio of [...FIXED_CROP_RATIOS, 'free'] as const) {
    for (const rotation of [0, 90, 180, 270]) {
      for (const handle of handles) {
        for (const delta of [-10000, -100, 100, 10000]) {
          const edits: PhotoEdits = { ...DEFAULT_PHOTO_EDITS, cropRatio, rotation, cropZoom: 2 };
          const before = photoCrop(2000, 1200, edits);
          const after = photoCrop(2000, 1200, {
            ...edits,
            ...dragPhotoCrop(2000, 1200, edits, handle, delta, -delta),
          });
          expect(after.width).toBeGreaterThan(0);
          expect(after.height).toBeGreaterThan(0);
          expect(after.x).toBeGreaterThanOrEqual(0);
          expect(after.y).toBeGreaterThanOrEqual(0);
          expect(after.x + after.width).toBeLessThanOrEqual(after.orientedWidth);
          expect(after.y + after.height).toBeLessThanOrEqual(after.orientedHeight);
          if (cropRatio !== 'free') {
            const base = photoCrop(2000, 1200, { ...edits, cropZoom: 1 });
            expect(Math.abs(after.width - (after.height * base.width) / base.height)).toBeLessThan(
              2,
            );
          }
          if (handle === 'move')
            expect([after.width, after.height]).toEqual([before.width, before.height]);
        }
      }
    }
  }
});

it('fixed corner resizing preserves the opposite corner and side resizing preserves its opposite edge', () => {
  const edits: PhotoEdits = { ...DEFAULT_PHOTO_EDITS, cropRatio: '4:3', cropZoom: 2 };
  const before = photoCrop(2000, 1200, edits);
  const corner = photoCrop(2000, 1200, {
    ...edits,
    ...dragPhotoCrop(2000, 1200, edits, 'nw', 100, 75),
  });
  expect(corner.x + corner.width).toBe(before.x + before.width);
  expect(corner.y + corner.height).toBe(before.y + before.height);
  const side = photoCrop(2000, 1200, {
    ...edits,
    ...dragPhotoCrop(2000, 1200, edits, 'e', -100, 0),
  });
  expect(side.x).toBe(before.x);
  expect(Math.abs(side.y + side.height / 2 - before.y - before.height / 2)).toBeLessThanOrEqual(1);
});

/** Signed distance of the nearest crop corner to the rotated photo polygon edges. */
function cornerMargin(
  width: number,
  height: number,
  edits: PhotoEdits,
  rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  },
) {
  const rotated = edits.rotation % 180 !== 0;
  const baseWidth = rotated ? height : width;
  const baseHeight = rotated ? width : height;
  const radians = ((edits.straighten ?? 0) * Math.PI) / 180;
  const cos = Math.cos(radians),
    sin = Math.sin(radians);
  const orientedWidth = baseWidth * Math.abs(cos) + baseHeight * Math.abs(sin);
  const orientedHeight = baseWidth * Math.abs(sin) + baseHeight * Math.abs(cos);
  return Math.min(
    ...[
      [rect.x, rect.y],
      [rect.x + rect.width, rect.y],
      [rect.x, rect.y + rect.height],
      [rect.x + rect.width, rect.y + rect.height],
    ].map(([px, py]) => {
      const dx = px! - orientedWidth / 2,
        dy = py! - orientedHeight / 2;
      const qx = cos * dx + sin * dy,
        qy = -sin * dx + cos * dy;
      return Math.min(baseWidth / 2 - Math.abs(qx), baseHeight / 2 - Math.abs(qy));
    }),
  );
}

it('keeps every crop corner on photo pixels at any straighten angle, size and drag extreme', () => {
  const handles: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'move'];
  for (const straighten of [-12.5, 10, 30]) {
    for (const cropRatio of ['free', '1:1', '16:9'] as const) {
      for (const handle of handles) {
        for (const [dx, dy] of [
          [-100000, 0],
          [100000, 0],
          [0, -100000],
          [0, 100000],
          [-100000, -100000],
          [100000, 100000],
        ]) {
          const edits: PhotoEdits = {
            ...DEFAULT_PHOTO_EDITS,
            straighten,
            cropRatio,
            cropAspect: 1.6,
            cropZoom: 2.5,
          };
          const after = photoCrop(2000, 1200, {
            ...edits,
            ...dragPhotoCrop(2000, 1200, edits, handle, dx, dy),
          });
          expect(cornerMargin(2000, 1200, edits, after) + 1).toBeGreaterThanOrEqual(0);
        }
      }
    }
  }
});

it('lets a straightened crop travel to the photo edge instead of a centred band', () => {
  const edits: PhotoEdits = {
    ...DEFAULT_PHOTO_EDITS,
    straighten: 10,
    cropAspect: 2,
    cropZoom: 3,
  };
  const before = photoCrop(4000, 3000, edits);
  const patch = dragPhotoCrop(4000, 3000, edits, 'move', 0, -100000);
  const after = photoCrop(4000, 3000, { ...edits, ...patch });
  expect(after.y).toBeLessThan(before.y);
  // The old model kept movement inside the centred inscribed rectangle:
  // fitHeight below is exactly that rectangle, whose top was (orientedHeight - fitHeight) / 2.
  const radians = (edits.straighten * Math.PI) / 180;
  const baseWidth = 4000,
    baseHeight = 3000,
    ratio = 2;
  const fitHeight = Math.min(
    baseHeight,
    baseWidth / ratio,
    baseHeight / (ratio * Math.abs(Math.sin(radians)) + Math.cos(radians)),
    baseWidth / (ratio * Math.cos(radians) + Math.abs(Math.sin(radians))),
  );
  const orientedHeight = baseWidth * Math.abs(Math.sin(radians)) + baseHeight * Math.cos(radians);
  expect(after.y).toBeLessThan((orientedHeight - fitHeight) / 2);
  expect(cornerMargin(4000, 3000, edits, after)).toBeGreaterThanOrEqual(-1);
  expect(cornerMargin(4000, 3000, edits, after)).toBeLessThan(2);
});

it('lets straightened resize handles reach the photo edge at their real position', () => {
  for (const handle of ['e', 'se', 'n'] as CropHandle[]) {
    const edits: PhotoEdits = {
      ...DEFAULT_PHOTO_EDITS,
      straighten: 10,
      cropRatio: '1:1',
      cropZoom: 3,
    };
    const before = photoCrop(4000, 3000, edits);
    const after = photoCrop(4000, 3000, {
      ...edits,
      ...dragPhotoCrop(4000, 3000, edits, handle, 100000, -100000),
    });
    expect(after.width).toBeGreaterThan(before.width);
    const margin = cornerMargin(4000, 3000, edits, after);
    expect(margin).toBeGreaterThanOrEqual(-1);
    expect(margin).toBeLessThan(2);
  }
});

it('keeps centred straighten crops exactly where the previous model placed them', () => {
  const edits: PhotoEdits = {
    ...DEFAULT_PHOTO_EDITS,
    straighten: 10,
    cropRatio: 'original',
    cropZoom: 1,
  };
  const region = photoCrop(4000, 3000, edits);
  const radians = (edits.straighten * Math.PI) / 180;
  const cos = Math.cos(radians),
    sin = Math.sin(radians);
  const orientedWidth = 4000 * cos + 3000 * sin,
    orientedHeight = 4000 * sin + 3000 * cos;
  const ratio = 4000 / 3000;
  const fitHeight = Math.min(
    3000,
    4000 / ratio,
    3000 / (ratio * sin + cos),
    4000 / (ratio * cos + sin),
  );
  const fitWidth = fitHeight * ratio;
  for (const [actual, expected] of [
    [region.width, fitWidth],
    [region.height, fitHeight],
    [region.x, (orientedWidth - fitWidth) / 2],
    [region.y, (orientedHeight - fitHeight) / 2],
  ] as const)
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1);
});

import { photoCrop, type PhotoCropRegion, type PhotoEdits } from './photo-editor-model';

export type CropHandle = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
type Rect = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };
/** Half-plane a*x + b*y <= c in oriented source pixels. */
type Plane = { a: number; b: number; c: number };
/** Corner position as anchor + direction * width. */
type Affine = { ax: number; ay: number; bx: number; by: number };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const EPS = 1e-9;

/**
 * Edges of the actual photo polygon after straighten. The oriented bounding box is
 * larger than the photo, so crop travel and resizing must stay inside these planes.
 */
function photoPlanes(region: PhotoCropRegion): Plane[] {
  const halfWidth = region.baseWidth / 2,
    halfHeight = region.baseHeight / 2;
  const { cos, sin, centerX, centerY } = region;
  return [
    { a: cos, b: sin, c: halfWidth + cos * centerX + sin * centerY },
    { a: -cos, b: -sin, c: halfWidth - cos * centerX - sin * centerY },
    { a: -sin, b: cos, c: halfHeight - sin * centerX + cos * centerY },
    { a: sin, b: -cos, c: halfHeight + sin * centerX - cos * centerY },
  ];
}

function xRangeAt(planes: Plane[], y: number): { lo: number; hi: number } {
  let lo = -Infinity,
    hi = Infinity;
  for (const { a, b, c } of planes) {
    if (Math.abs(a) < EPS) continue;
    const bound = (c - b * y) / a;
    if (a > 0) hi = Math.min(hi, bound);
    else lo = Math.max(lo, bound);
  }
  return { lo, hi };
}

function yRangeAt(planes: Plane[], x: number): { lo: number; hi: number } {
  let lo = -Infinity,
    hi = Infinity;
  for (const { a, b, c } of planes) {
    if (Math.abs(b) < EPS) continue;
    const bound = (c - a * x) / b;
    if (b > 0) hi = Math.min(hi, bound);
    else lo = Math.max(lo, bound);
  }
  return { lo, hi };
}

function clipPolygon(polygon: Point[], plane: Plane): Point[] {
  const distance = (point: Point) => plane.a * point.x + plane.b * point.y - plane.c;
  const result: Point[] = [];
  for (let index = 0; index < polygon.length; index++) {
    const current = polygon[index],
      next = polygon[(index + 1) % polygon.length];
    const currentDistance = distance(current),
      nextDistance = distance(next);
    if (currentDistance <= EPS) result.push(current);
    if (
      (currentDistance > EPS && nextDistance < -EPS) ||
      (currentDistance < -EPS && nextDistance > EPS)
    ) {
      const ratio = currentDistance / (currentDistance - nextDistance);
      result.push({
        x: current.x + (next.x - current.x) * ratio,
        y: current.y + (next.y - current.y) * ratio,
      });
    }
  }
  return result;
}

/** Nearest point of a convex polygon; returns the point itself when it is inside. */
function nearestOnPolygon(polygon: Point[], target: Point): Point {
  if (polygon.length < 3) return target;
  let inside = true,
    orientation = 0;
  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index],
      b = polygon[(index + 1) % polygon.length];
    const cross = (b.x - a.x) * (target.y - a.y) - (b.y - a.y) * (target.x - a.x);
    if (Math.abs(cross) < 1e-6) continue;
    const sign = Math.sign(cross);
    if (orientation === 0) orientation = sign;
    else if (sign !== orientation) {
      inside = false;
      break;
    }
  }
  if (inside) return target;
  let best = polygon[0],
    bestDistance = Infinity;
  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index],
      b = polygon[(index + 1) % polygon.length];
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const t =
      lengthSquared > 0
        ? clamp(((target.x - a.x) * dx + (target.y - a.y) * dy) / lengthSquared, 0, 1)
        : 0;
    const point = { x: a.x + dx * t, y: a.y + dy * t };
    const distance = (point.x - target.x) ** 2 + (point.y - target.y) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = point;
    }
  }
  return best;
}

/** Encode a bounded rectangle in oriented source pixels; preview and export use photoCrop. */
export function cropRectPatch(
  width: number,
  height: number,
  edits: PhotoEdits,
  rect: Rect,
): Partial<PhotoEdits> {
  const source = photoCrop(width, height, edits, false);
  const cropAspect = rect.width / rect.height;
  const base = photoCrop(width, height, { ...edits, cropAspect, cropZoom: 1 }, false);
  // The crop centre is normalized inside the exact feasible range of the photo polygon,
  // so the same values round-trip through photoCrop at any straighten angle.
  const cos = source.cos,
    sin = source.sin;
  const absCos = Math.abs(cos),
    absSin = Math.abs(sin);
  const qMaxX = Math.max(0, (source.baseWidth - (absCos * rect.width + absSin * rect.height)) / 2);
  const qMaxY = Math.max(0, (source.baseHeight - (absSin * rect.width + absCos * rect.height)) / 2);
  const dx = rect.x + rect.width / 2 - source.centerX,
    dy = rect.y + rect.height / 2 - source.centerY;
  const qx = cos * dx + sin * dy,
    qy = -sin * dx + cos * dy;
  return {
    cropAspect: edits.cropRatio === 'free' ? cropAspect : edits.cropAspect,
    cropZoom: clamp(base.width / rect.width, 1, 16),
    cropX: qMaxX > EPS ? clamp((qx / qMaxX + 1) / 2, 0, 1) : 0.5,
    cropY: qMaxY > EPS ? clamp((qy / qMaxY + 1) / 2, 0, 1) : 0.5,
  };
}

/** Free-ratio corners slide along the real photo edges instead of a hidden box. */
function dragFreeCropCorner(
  region: PhotoCropRegion,
  handle: 'nw' | 'ne' | 'se' | 'sw',
  dx: number,
  dy: number,
  minimum: { width: number; height: number },
): Rect {
  const { x, y, width: cw, height: ch } = region;
  const west = handle.includes('w'),
    east = handle.includes('e');
  const north = handle.includes('n'),
    south = handle.includes('s');
  const anchorX = west ? x + cw : x,
    anchorY = north ? y + ch : y;
  const minWidth = Math.min(cw, Math.max(region.baseWidth / 16, minimum.width));
  const minHeight = Math.min(ch, Math.max(region.baseHeight / 16, minimum.height));
  const planes = [
    ...photoPlanes(region),
    east ? { a: -1, b: 0, c: -(anchorX + minWidth) } : { a: 1, b: 0, c: anchorX - minWidth },
    south ? { a: 0, b: -1, c: -(anchorY + minHeight) } : { a: 0, b: 1, c: anchorY - minHeight },
  ];
  let polygon: Point[] = [
    { x: 0, y: 0 },
    { x: region.orientedWidth, y: 0 },
    { x: region.orientedWidth, y: region.orientedHeight },
    { x: 0, y: region.orientedHeight },
  ];
  for (const plane of planes) polygon = clipPolygon(polygon, plane);
  if (polygon.length < 3) return { x, y, width: cw, height: ch };
  const corner = nearestOnPolygon(polygon, {
    x: (east ? x + cw : x) + dx,
    y: (south ? y + ch : y) + dy,
  });
  return east
    ? south
      ? { x, y, width: corner.x - x, height: corner.y - y }
      : { x, y: corner.y, width: corner.x - x, height: anchorY - corner.y }
    : south
      ? { x: corner.x, y, width: anchorX - corner.x, height: corner.y - y }
      : { x: corner.x, y: corner.y, width: anchorX - corner.x, height: anchorY - corner.y };
}

/** Resize against an opposite corner/edge, enforcing free bounds or the selected ratio. */
export function dragPhotoCrop(
  width: number,
  height: number,
  edits: PhotoEdits,
  handle: CropHandle,
  dx: number,
  dy: number,
  minimum = { width: 1, height: 1 },
): Partial<PhotoEdits> {
  const region = photoCrop(width, height, edits, false);
  const planes = photoPlanes(region);
  const { x, y, width: cw, height: ch } = region;
  if (handle === 'move') {
    // Clamp the centre along the photo's own axes: the crop may travel anywhere the
    // rotated photo actually covers, instead of a smaller centred box.
    const centerX = x + cw / 2 + dx,
      centerY = y + ch / 2 + dy;
    const relX = centerX - region.centerX,
      relY = centerY - region.centerY;
    const qx = clamp(region.cos * relX + region.sin * relY, -region.qMaxX, region.qMaxX);
    const qy = clamp(-region.sin * relX + region.cos * relY, -region.qMaxY, region.qMaxY);
    return cropRectPatch(width, height, edits, {
      x: region.centerX + region.cos * qx - region.sin * qy - cw / 2,
      y: region.centerY + region.sin * qx + region.cos * qy - ch / 2,
      width: cw,
      height: ch,
    });
  }
  const west = handle.includes('w'),
    east = handle.includes('e');
  const north = handle.includes('n'),
    south = handle.includes('s');
  const right = x + cw,
    bottom = y + ch;
  if (edits.cropRatio === 'free') {
    if ((west || east) && (north || south)) {
      const corner = handle as 'nw' | 'ne' | 'se' | 'sw';
      return cropRectPatch(
        width,
        height,
        edits,
        dragFreeCropCorner(region, corner, dx, dy, minimum),
      );
    }
    const minWidth = Math.min(cw, Math.max(region.baseWidth / 16, minimum.width));
    const minHeight = Math.min(ch, Math.max(region.baseHeight / 16, minimum.height));
    if (east || west) {
      const topRange = xRangeAt(planes, y),
        bottomRange = xRangeAt(planes, y + ch);
      const left = west
        ? clamp(x + dx, Math.max(topRange.lo, bottomRange.lo), right - minWidth)
        : x;
      const nextRight = east
        ? clamp(right + dx, left + minWidth, Math.min(topRange.hi, bottomRange.hi))
        : right;
      return cropRectPatch(width, height, edits, {
        x: left,
        y,
        width: nextRight - left,
        height: ch,
      });
    }
    const leftRange = yRangeAt(planes, x),
      rightRange = yRangeAt(planes, x + cw);
    const top = north
      ? clamp(y + dy, Math.max(leftRange.lo, rightRange.lo), bottom - minHeight)
      : y;
    const nextBottom = south
      ? clamp(bottom + dy, top + minHeight, Math.min(leftRange.hi, rightRange.hi))
      : bottom;
    return cropRectPatch(width, height, edits, {
      x,
      y: top,
      width: cw,
      height: nextBottom - top,
    });
  }
  const base = photoCrop(width, height, { ...edits, cropZoom: 1 }, false);
  const ratio = base.width / base.height;
  let corners: Affine[];
  let wanted: number;
  const anchorX = west ? right : x,
    anchorY = north ? bottom : y;
  const centerX = x + cw / 2,
    centerY = y + ch / 2;
  let next: Rect;
  if ((west || east) && (north || south)) {
    wanted =
      Math.abs(dx) / cw >= Math.abs(dy) / ch
        ? cw + (west ? -dx : dx)
        : (ch + (north ? -dy : dy)) * ratio;
    const directionX = west ? -1 : 0,
      directionY = north ? -1 / ratio : 0;
    corners = [
      { ax: anchorX, ay: anchorY, bx: directionX, by: directionY },
      { ax: anchorX, ay: anchorY, bx: directionX + 1, by: directionY },
      { ax: anchorX, ay: anchorY, bx: directionX, by: directionY + 1 / ratio },
      { ax: anchorX, ay: anchorY, bx: directionX + 1, by: directionY + 1 / ratio },
    ];
  } else if (west || east) {
    wanted = cw + (west ? -dx : dx);
    const directionX = west ? -1 : 0,
      directionY = -1 / (2 * ratio);
    corners = [
      { ax: anchorX, ay: centerY, bx: directionX, by: directionY },
      { ax: anchorX, ay: centerY, bx: directionX + 1, by: directionY },
      { ax: anchorX, ay: centerY, bx: directionX, by: directionY + 1 / ratio },
      { ax: anchorX, ay: centerY, bx: directionX + 1, by: directionY + 1 / ratio },
    ];
  } else {
    wanted = (ch + (north ? -dy : dy)) * ratio;
    const directionX = -1 / 2,
      directionY = north ? -1 / ratio : 0;
    corners = [
      { ax: centerX, ay: anchorY, bx: directionX, by: directionY },
      { ax: centerX, ay: anchorY, bx: directionX + 1, by: directionY },
      { ax: centerX, ay: anchorY, bx: directionX, by: directionY + 1 / ratio },
      { ax: centerX, ay: anchorY, bx: directionX + 1, by: directionY + 1 / ratio },
    ];
  }
  let lower = -Infinity,
    upper = Infinity;
  for (const plane of planes) {
    for (const corner of corners) {
      const offset = plane.a * corner.ax + plane.b * corner.ay - plane.c;
      const slope = plane.a * corner.bx + plane.b * corner.by;
      if (Math.abs(slope) < EPS) continue;
      const bound = -offset / slope;
      if (slope > 0) upper = Math.min(upper, bound);
      else lower = Math.max(lower, bound);
    }
  }
  const minWidth = Math.max(base.width / 16, minimum.width, minimum.height * ratio);
  const t = clamp(clamp(wanted, lower, upper), Math.min(minWidth, upper), upper);
  if ((west || east) && (north || south))
    next = {
      x: west ? anchorX - t : anchorX,
      y: north ? anchorY - t / ratio : anchorY,
      width: t,
      height: t / ratio,
    };
  else if (west || east)
    next = {
      x: west ? anchorX - t : anchorX,
      y: centerY - t / (2 * ratio),
      width: t,
      height: t / ratio,
    };
  else
    next = {
      x: centerX - t / 2,
      y: north ? anchorY - t / ratio : anchorY,
      width: t,
      height: t / ratio,
    };
  return cropRectPatch(width, height, edits, next);
}

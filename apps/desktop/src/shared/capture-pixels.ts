export interface Point {
  x: number;
  y: number;
}
export interface Region extends Point {
  width: number;
  height: number;
}

export function captureRegion(
  start: Point,
  end: Point,
  viewWidth: number,
  viewHeight: number,
  pixelWidth: number,
  pixelHeight: number,
): Region | null {
  if (start.x === end.x || start.y === end.y) return null;
  const scale = (value: number, view: number, pixels: number) =>
    Math.min(pixels, Math.max(0, Math.round((value * pixels) / view)));
  const left = scale(Math.min(start.x, end.x), viewWidth, pixelWidth);
  const right = scale(Math.max(start.x, end.x), viewWidth, pixelWidth);
  const top = scale(Math.min(start.y, end.y), viewHeight, pixelHeight);
  const bottom = scale(Math.max(start.y, end.y), viewHeight, pixelHeight);
  return right > left && bottom > top
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : null;
}

export function strokePixels(
  from: Point,
  to: Point,
  size: number,
  stamp: (x: number, y: number, size: number) => void,
) {
  let { x, y } = from;
  const dx = Math.abs(to.x - x),
    dy = Math.abs(to.y - y);
  const sx = Math.sign(to.x - x),
    sy = Math.sign(to.y - y);
  let error = dx - dy;
  const radius = Math.floor(size / 2);
  for (;;) {
    stamp(x - radius, y - radius, size);
    if (x === to.x && y === to.y) return;
    const step = 2 * error;
    if (step > -dy) {
      error -= dy;
      x += sx;
    }
    if (step < dx) {
      error += dx;
      y += sy;
    }
  }
}

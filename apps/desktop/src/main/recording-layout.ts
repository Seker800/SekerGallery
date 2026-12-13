import type { Region } from '../shared/capture-pixels';

const controlWidth = 282;
const controlHeight = 48;
export const recordingOutlineGap = 5;

export function readRecordingRegion(value: unknown, frame: Pick<Region, 'width' | 'height'>) {
  if (!value || typeof value !== 'object') return null;
  const { x, y, width, height } = value as Partial<Region>;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    ![x, y, width, height].every(Number.isSafeInteger) ||
    x < 0 ||
    y < 0 ||
    width <= 0 ||
    height <= 0 ||
    x + width > frame.width ||
    y + height > frame.height
  )
    return null;
  return { x, y, width, height };
}

export function toDisplayRegion(
  crop: Region,
  display: Region,
  frame: Pick<Region, 'width' | 'height'>,
): Region {
  const x = display.x + Math.floor((crop.x * display.width) / frame.width);
  const y = display.y + Math.floor((crop.y * display.height) / frame.height);
  const right = display.x + Math.ceil(((crop.x + crop.width) * display.width) / frame.width);
  const bottom = display.y + Math.ceil(((crop.y + crop.height) * display.height) / frame.height);
  return { x, y, width: right - x, height: bottom - y };
}

export function recordingControls(crop: Region, workAreas: readonly Region[]): Region | null {
  const gap = recordingOutlineGap + 4;
  for (const area of workAreas) {
    if (area.width < controlWidth || area.height < controlHeight) continue;
    const maxX = area.x + area.width - controlWidth;
    const maxY = area.y + area.height - controlHeight;
    const x = Math.max(area.x, Math.min(crop.x + crop.width - controlWidth, maxX));
    const y = Math.max(area.y, Math.min(crop.y, maxY));
    const candidates = [
      { x, y: Math.max(area.y, crop.y + crop.height + gap) },
      { x, y: Math.min(maxY, crop.y - gap - controlHeight) },
      { x: Math.max(area.x, crop.x + crop.width + gap), y },
      { x: Math.min(maxX, crop.x - gap - controlWidth), y },
    ];
    const fit = candidates.find(
      (point) => point.x >= area.x && point.x <= maxX && point.y >= area.y && point.y <= maxY,
    );
    if (fit) return { ...fit, width: controlWidth, height: controlHeight };
  }
  return null;
}

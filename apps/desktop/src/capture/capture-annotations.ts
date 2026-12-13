import { strokePixels, type Point, type Region } from '../shared/capture-pixels';

export const tools = [
  'move',
  'brush',
  'rect',
  'ellipse',
  'arrow',
  'text',
  'marker',
  'mosaic',
  'eraser',
] as const;
export type Tool = (typeof tools)[number];

export interface Mark {
  tool: Exclude<Tool, 'move'>;
  points: Point[];
  size: number;
  color: string;
  text?: string;
}

export function paintMark(
  context: CanvasRenderingContext2D,
  desktop: HTMLCanvasElement,
  region: Region,
  mark: Mark,
  fromIndex = 0,
) {
  const first = mark.points[0]!;
  const last = mark.points.at(-1)!;
  context.save();
  context.translate(-region.x, -region.y);
  context.fillStyle = mark.color;
  context.strokeStyle = mark.color;
  context.lineWidth = mark.size;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  if (mark.tool === 'brush' || mark.tool === 'eraser' || mark.tool === 'mosaic') {
    const mosaic = mark.tool === 'mosaic';
    if (mark.tool === 'eraser') context.globalCompositeOperation = 'destination-out';
    const blocks = new Set<string>();
    for (let index = fromIndex; index < mark.points.length; index++) {
      const point = mark.points[index]!;
      strokePixels(
        mark.points[Math.max(0, index - 1)] ?? point,
        point,
        mosaic ? mark.size * 4 : mark.size,
        (x, y, size) => {
          if (!mosaic) {
            context.fillRect(x, y, size, size);
            return;
          }
          // Align tiles to the frozen display so reselecting the area keeps the same redaction.
          for (let blockY = Math.floor(y / size) * size; blockY < y + size; blockY += size) {
            for (let blockX = Math.floor(x / size) * size; blockX < x + size; blockX += size) {
              const id = `${blockX},${blockY}`;
              if (blocks.has(id)) continue;
              blocks.add(id);
              const sampleX = Math.min(
                desktop.width - 1,
                Math.max(0, blockX + Math.floor(size / 2)),
              );
              const sampleY = Math.min(
                desktop.height - 1,
                Math.max(0, blockY + Math.floor(size / 2)),
              );
              context.drawImage(desktop, sampleX, sampleY, 1, 1, blockX, blockY, size, size);
            }
          }
        },
      );
    }
  } else if (mark.tool === 'text' || mark.tool === 'marker') {
    const fontSize = mark.size;
    context.font = `600 ${fontSize}px system-ui`;
    if (mark.tool === 'marker') {
      const diameter = Math.max(fontSize + 10, context.measureText(mark.text ?? '').width + 10);
      context.beginPath();
      context.arc(first.x, first.y, diameter / 2, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#fff';
      context.textBaseline = 'middle';
      context.textAlign = 'center';
    } else context.textBaseline = 'top';
    context.fillText(mark.text ?? '', first.x, first.y);
  } else if (mark.tool === 'rect') {
    context.strokeRect(first.x, first.y, last.x - first.x, last.y - first.y);
  } else {
    context.beginPath();
    if (mark.tool === 'ellipse') {
      context.ellipse(
        (first.x + last.x) / 2,
        (first.y + last.y) / 2,
        Math.abs(last.x - first.x) / 2,
        Math.abs(last.y - first.y) / 2,
        0,
        0,
        Math.PI * 2,
      );
    } else {
      const angle = Math.atan2(last.y - first.y, last.x - first.x);
      const head = Math.min(Math.hypot(last.x - first.x, last.y - first.y) / 2, mark.size * 3 + 8);
      context.moveTo(first.x, first.y);
      context.lineTo(last.x, last.y);
      for (const offset of [-Math.PI / 6, Math.PI / 6]) {
        context.moveTo(last.x, last.y);
        context.lineTo(
          last.x - head * Math.cos(angle + offset),
          last.y - head * Math.sin(angle + offset),
        );
      }
    }
    context.stroke();
  }
  context.restore();
}

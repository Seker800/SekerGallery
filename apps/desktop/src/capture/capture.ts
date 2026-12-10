import { captureRegion, strokePixels, type Point, type Region } from '../shared/capture-pixels';
import type { CaptureBridge, CaptureMode } from '../shared/capture-bridge';
import { recordSelection } from './record-selection';

declare global {
  interface Window {
    desktopCapture: CaptureBridge;
  }
}
const bridge = window.desktopCapture;
function element<T extends HTMLElement>(id: string) {
  return document.getElementById(id)! as T;
}
const desktop = element<HTMLImageElement>('desktop');
const selection = element('selection');
const toolbar = element('toolbar');
const ink = element<HTMLCanvasElement>('ink');
const context = ink.getContext('2d')!;
const undo = element<HTMLButtonElement>('undo');
const finish = element<HTMLButtonElement>('finish');
const labels = {
  screenshot: 'Screenshot',
  recording: 'Record',
  move: 'Region',
  brush: 'Brush',
  eraser: 'Eraser',
  undo: 'Undo',
  cancel: 'Cancel',
  finish: 'Save to Temporary',
  hint: 'Drag to select · Esc to cancel',
};
type Tool = 'move' | 'brush' | 'eraser';
interface Stroke {
  points: Point[];
  size: number;
  color: string;
  erase: boolean;
}
let mode: CaptureMode = 'screenshot';
let tool: Tool = 'move';
let isEnglish = false;
let busy = false;
let local: Region | null = null;
let native: Region | null = null;
const strokes: Stroke[] = [];
let drawing: Stroke | null = null;
let drag: { start: Point; original: Region | null; edge: string | null } | null = null;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const point = (event: PointerEvent) => ({
  x: clamp(event.clientX, 0, innerWidth),
  y: clamp(event.clientY, 0, innerHeight),
});
function showError(error: unknown) {
  const message = element('error');
  message.textContent = error instanceof Error ? error.message : String(error);
  message.hidden = false;
}
function setMode(next: CaptureMode) {
  mode = next;
  for (const name of ['screenshot', 'recording'])
    element(name).setAttribute('aria-pressed', String(name === next));
  element('tools').hidden = next === 'recording';
  element('audio').hidden = next === 'screenshot';
  finish.textContent =
    next === 'screenshot'
      ? isEnglish
        ? 'Save to Temporary'
        : '存入临时'
      : isEnglish
        ? 'Start recording'
        : '开始录屏';
  if (next === 'recording') setTool('move');
  ink.style.visibility = next === 'recording' ? 'hidden' : 'visible';
  placeToolbar();
}
function setTool(next: Tool) {
  tool = next;
  for (const name of ['move', 'brush', 'eraser'])
    element(name).setAttribute('aria-pressed', String(name === next));
  selection.style.cursor = next === 'move' ? 'move' : 'crosshair';
}
function placeToolbar() {
  if (!local || toolbar.hidden) return;
  const below = local.y + local.height + 13;
  const y =
    below + toolbar.offsetHeight <= innerHeight - 8 ? below : local.y - toolbar.offsetHeight - 13;
  toolbar.style.left = `${clamp(local.x + local.width - toolbar.offsetWidth, 8, innerWidth - toolbar.offsetWidth - 8)}px`;
  toolbar.style.top = `${clamp(y, 8, innerHeight - toolbar.offsetHeight - 8)}px`;
}
function drawRegion(first: Point, last: Point) {
  const next = captureRegion(
    first,
    last,
    innerWidth,
    innerHeight,
    desktop.naturalWidth,
    desktop.naturalHeight,
  );
  if (!next) return;
  const changed =
    !native ||
    next.x !== native.x ||
    next.y !== native.y ||
    next.width !== native.width ||
    next.height !== native.height;
  native = next;
  local = {
    x: Math.min(first.x, last.x),
    y: Math.min(first.y, last.y),
    width: Math.abs(first.x - last.x),
    height: Math.abs(first.y - last.y),
  };
  Object.assign(selection.style, {
    left: `${local.x}px`,
    top: `${local.y}px`,
    width: `${local.width}px`,
    height: `${local.height}px`,
  });
  if (changed) {
    // Strokes stay anchored to captured screen pixels as the region moves or resizes.
    ink.width = native.width;
    ink.height = native.height;
    redraw();
  }
  selection.hidden = false;
  element('hint').hidden = true;
  element('dimensions').textContent = `${native.width} × ${native.height}`;
}
function pixel(at: Point, bound: Region): Point {
  return {
    x:
      bound.x +
      Math.min(bound.width - 1, Math.floor(((at.x - local!.x) * bound.width) / local!.width)),
    y:
      bound.y +
      Math.min(bound.height - 1, Math.floor(((at.y - local!.y) * bound.height) / local!.height)),
  };
}
function paint(stroke: Stroke, from: Point, to: Point) {
  if (!native) return;
  const origin = native;
  context.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over';
  context.fillStyle = stroke.erase ? '#000' : stroke.color;
  strokePixels(from, to, stroke.size, (x, y, size) =>
    context.fillRect(x - origin.x, y - origin.y, size, size),
  );
}
function redraw() {
  context.clearRect(0, 0, ink.width, ink.height);
  for (const stroke of strokes)
    stroke.points.forEach((current, index) =>
      paint(stroke, stroke.points[Math.max(0, index - 1)] ?? current, current),
    );
  undo.disabled = !strokes.length;
}
function undoStroke() {
  if (busy || mode !== 'screenshot' || drawing) return;
  strokes.pop();
  redraw();
}
function strokeTo(event: PointerEvent) {
  if (!drawing || !native) return;
  const next = pixel(point(event), native);
  const last = drawing.points.at(-1) ?? next;
  if (last.x === next.x && last.y === next.y) return;
  drawing.points.push(next);
  paint(drawing, last, next);
}

document.addEventListener('pointerdown', (event) => {
  if (
    busy ||
    !desktop.complete ||
    !desktop.naturalWidth ||
    event.button !== 0 ||
    (event.target as HTMLElement).closest('#toolbar')
  )
    return;
  const target = event.target as HTMLElement;
  const at = point(event);
  const inside = selection.contains(target);
  const edge = target.dataset.edge ?? null;
  if (native && inside && !edge && tool !== 'move' && mode === 'screenshot') {
    const start = pixel(at, native);
    const width = Number(element<HTMLInputElement>('size').value);
    drawing = {
      points: [start],
      size: clamp(Math.round(width) || 1, 1, 128),
      erase: tool === 'eraser',
      color: element<HTMLInputElement>('color').value,
    };
    paint(drawing, start, start);
  } else {
    drag = { start: at, original: inside ? local : null, edge };
    toolbar.hidden = true;
  }
  document.body.setPointerCapture(event.pointerId);
});
document.addEventListener('pointermove', (event) => {
  if (drawing) {
    strokeTo(event);
    return;
  }
  if (!drag) return;
  const at = point(event);
  const old = drag.original;
  if (!old) {
    drawRegion(drag.start, at);
    return;
  }
  if (drag.edge) {
    const fixed = {
      x: drag.edge.includes('w') ? old.x + old.width : old.x,
      y: drag.edge.includes('n') ? old.y + old.height : old.y,
    };
    drawRegion(fixed, at);
  } else {
    const x = clamp(old.x + at.x - drag.start.x, 0, innerWidth - old.width);
    const y = clamp(old.y + at.y - drag.start.y, 0, innerHeight - old.height);
    drawRegion({ x, y }, { x: x + old.width, y: y + old.height });
  }
});
function endPointer(event: PointerEvent) {
  if (drawing) {
    strokeTo(event);
    strokes.push(drawing);
    drawing = null;
    undo.disabled = false;
  }
  drag = null;
  if (native) {
    toolbar.hidden = false;
    placeToolbar();
  }
}
document.addEventListener('pointerup', endPointer);
document.addEventListener('pointercancel', endPointer);

async function save() {
  if (!native || busy) return;
  busy = true;
  finish.disabled = true;
  element('error').hidden = true;
  try {
    if (mode === 'recording') {
      await recordSelection(
        bridge,
        native,
        desktop.naturalWidth,
        desktop.naturalHeight,
        element<HTMLInputElement>('system').checked,
        element<HTMLInputElement>('microphone').checked,
      );
      return;
    }
    const output = document.createElement('canvas');
    const { x, y, width, height } = native;
    output.width = width;
    output.height = height;
    const target = output.getContext('2d')!;
    target.drawImage(desktop, x, y, width, height, 0, 0, width, height);
    target.drawImage(ink, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error(isEnglish ? 'Could not save screenshot.' : '无法保存截图。');
    await bridge.screenshot(await blob.arrayBuffer());
  } catch (error) {
    showError(error);
  } finally {
    busy = false;
    finish.disabled = false;
  }
}
for (const name of ['move', 'brush', 'eraser'] as const)
  element(name).addEventListener('click', () => setTool(name));
for (const name of ['screenshot', 'recording'] as const)
  element(name).addEventListener('click', () => setMode(name));
undo.addEventListener('click', undoStroke);
finish.addEventListener('click', () => void save());
element('cancel').addEventListener('click', () => {
  if (!busy) void bridge.cancel().catch(showError);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !busy) void bridge.cancel().catch(showError);
  else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && !event.shiftKey) {
    event.preventDefault();
    undoStroke();
  } else if (
    event.key === 'Enter' &&
    !(event.target instanceof HTMLInputElement) &&
    !(event.target instanceof HTMLButtonElement)
  ) {
    event.preventDefault();
    void save();
  }
});
void bridge
  .preview()
  .then(({ image, mode, isEnglish: english, systemAudio }) => {
    isEnglish = english;
    if (english) {
      document.documentElement.lang = 'en';
      for (const [id, value] of Object.entries(labels)) element(id).textContent = value;
      element('system-option').lastChild!.textContent = 'System audio';
      element('microphone').parentElement!.lastChild!.textContent = 'Microphone';
      element('size').setAttribute('aria-label', 'Brush width in pixels');
      element('color').setAttribute('aria-label', 'Brush color');
    }
    element('system-option').hidden = !systemAudio;
    const url = URL.createObjectURL(new Blob([Uint8Array.from(image)], { type: 'image/png' }));
    desktop.addEventListener('load', () => URL.revokeObjectURL(url), { once: true });
    desktop.src = url;
    setMode(mode);
    setTool('move');
  })
  .catch(showError);

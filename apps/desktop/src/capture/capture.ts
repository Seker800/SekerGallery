import { paintCaptureFrame } from './capture-frame';
import { recordingQuality, recordingSettings } from './recording-quality';
import { captureRegion, type Point, type Region } from '../shared/capture-pixels';
import type { CaptureBridge, CaptureMode } from '../shared/capture-bridge';
import { paintMark, tools, type Mark, type Tool } from './capture-annotations';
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
const desktop = element<HTMLCanvasElement>('desktop');
const selection = element('selection');
const toolbar = element('toolbar');
const quality = element<HTMLSelectElement>('quality');
const ink = element<HTMLCanvasElement>('ink');
const context = ink.getContext('2d')!;
const undo = element<HTMLButtonElement>('undo');
const finish = element<HTMLButtonElement>('finish');
const captureMode = element<HTMLButtonElement>('capture-mode');
const size = element<HTMLInputElement>('size');
const sizes = { stroke: 5, text: 25, marker: 25 };
const labels = {
  move: ['移动选区', 'Move region'],
  brush: ['画笔', 'Brush'],
  rect: ['矩形', 'Rectangle'],
  ellipse: ['椭圆', 'Ellipse'],
  arrow: ['箭头', 'Arrow'],
  text: ['文字', 'Text'],
  marker: ['序号', 'Number'],
  mosaic: ['马赛克', 'Mosaic'],
  eraser: ['橡皮', 'Eraser'],
  undo: ['撤回', 'Undo'],
  cancel: ['取消', 'Cancel'],
  'apply-text': ['添加文字', 'Apply text'],
} as const;
const colors = ['#ff424d', '#ffb020', '#36c274', '#4fa7ff', '#ffffff', '#171920'];
const magnifier = element('magnifier');
const magnifierContext = element<HTMLCanvasElement>('magnifier-pixels').getContext('2d', {
  willReadFrequently: true,
})!;
const textForm = element<HTMLFormElement>('text-mark');
const textInput = element<HTMLInputElement>('text-value');
let textPoint: Point | null = null;
let recordingBufferBytes = 0;
let inkFrame = 0;
let inkDirty = false;
let color = colors[0]!;
let mode: CaptureMode = 'screenshot';
let tool: Tool = 'brush';
let spaceHeld = false;
let isEnglish = false;
let busy = false;
let local: Region | null = null;
let native: Region | null = null;
const marks: Mark[] = [];
let drawing: Mark | null = null;
let drag: { start: Point; original: Region | null; edge: string | null } | null = null;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const point = (event: PointerEvent) => ({
  x: clamp(event.clientX, 0, innerWidth),
  y: clamp(event.clientY, 0, innerHeight),
});
function updateEstimate() {
  if (!native || mode !== 'recording') return;
  const { videoBitsPerSecond } = recordingSettings(
    recordingQuality(quality.value),
    native.width,
    native.height,
  );
  const mb = Math.round((videoBitsPerSecond * 60) / 8_000_000);
  const estimate = element('estimate');
  estimate.textContent = isEnglish ? `≈${mb} MB/min` : `约 ${mb} MB/分钟`;
  estimate.title = isEnglish
    ? 'Estimated video size. Actual usage varies with motion and audio.'
    : '按目标码率估算，实际大小随画面和声音变化。';
}
quality.addEventListener('change', () => {
  updateEstimate();
  placeToolbar();
});
function showError(error: unknown) {
  const message = element('error');
  message.textContent = error instanceof Error ? error.message : String(error);
  message.hidden = false;
}
function setMode(next: CaptureMode) {
  mode = next;
  const recording = next === 'recording';
  captureMode.setAttribute('aria-pressed', String(recording));
  document.getElementById('record-icon')!.toggleAttribute('hidden', recording);
  document.getElementById('screenshot-icon')!.toggleAttribute('hidden', !recording);
  captureMode.title = isEnglish
    ? recording
      ? 'Return to screenshot'
      : 'Record this selection'
    : recording
      ? '返回截图'
      : '录制这个选区';
  element('capture-mode-label').textContent = recording
    ? isEnglish
      ? 'Back to screenshot'
      : '返回截图'
    : isEnglish
      ? 'Record'
      : '录屏';
  element('tools').hidden = next === 'recording';
  element('audio').hidden = next === 'screenshot';
  updateEstimate();
  element('finish-key').hidden = next === 'recording';
  element('finish-label').textContent =
    next === 'screenshot'
      ? isEnglish
        ? 'Done'
        : '完成'
      : isEnglish
        ? 'Start recording'
        : '开始录屏';
  setTool(next === 'recording' ? 'move' : 'brush');
  element('hint').textContent =
    next === 'recording'
      ? isEnglish
        ? 'Select a region · Use the tray or screenshot shortcut to stop'
        : '拖动选择录屏范围 · 录制中可用菜单栏或截图快捷键停止'
      : isEnglish
        ? 'Drag to select · Enter to copy · Esc to cancel'
        : '拖动选择范围 · 回车复制 · Esc 取消';
  ink.style.visibility = next === 'recording' ? 'hidden' : 'visible';
  placeToolbar();
}
function setTool(next: Tool) {
  tool = next;
  for (const name of tools) element(name).setAttribute('aria-pressed', String(name === next));
  updateSelectionCursor();
  const type = sizeType();
  element('size-control').hidden = next === 'move';
  size.min = type === 'stroke' ? '1' : '10';
  size.max = type === 'stroke' ? '40' : '96';
  size.value = String(sizes[type]);
  size.setAttribute(
    'aria-label',
    type === 'text'
      ? isEnglish
        ? 'Text size'
        : '文字字号'
      : type === 'marker'
        ? isEnglish
          ? 'Marker size'
          : '序号大小'
        : isEnglish
          ? 'Stroke width'
          : '笔画粗细',
  );
  updateSizePreview();
  placeToolbar();
}
function sizeType() {
  return tool === 'text' || tool === 'marker' ? tool : 'stroke';
}
function updateSelectionCursor() {
  selection.style.cursor = spaceHeld || tool === 'move' ? 'move' : 'crosshair';
}
function updateSizePreview() {
  const value = markSize();
  element('size-value').textContent = `${value} px`;
  const preview = element('size-preview');
  preview.style.backgroundColor = color;
  preview.style.setProperty('--preview-size', `${Math.min(value, 24)}px`);
}
size.addEventListener('input', () => {
  sizes[sizeType()] = markSize();
  updateSizePreview();
});
function placeToolbar() {
  if (!local || toolbar.hidden) return;
  const below = local.y + local.height + 13;
  const y =
    below + toolbar.offsetHeight <= innerHeight - 8 ? below : local.y - toolbar.offsetHeight - 13;
  toolbar.style.left = `${clamp(local.x + local.width - toolbar.offsetWidth, 8, innerWidth - toolbar.offsetWidth - 8)}px`;
  toolbar.style.top = `${clamp(y, 8, innerHeight - toolbar.offsetHeight - 8)}px`;
}
function drawRegion(first: Point, last: Point) {
  const next = captureRegion(first, last, innerWidth, innerHeight, desktop.width, desktop.height);
  if (!next) return;
  const resized = next.width !== native?.width || next.height !== native?.height;
  const changed = resized || next.x !== native?.x || next.y !== native?.y;
  native = next;
  if (resized) updateEstimate();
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
    if (marks.length || drawing) scheduleInk();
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
function scheduleInk() {
  inkDirty = true;
  if (!inkFrame) inkFrame = requestAnimationFrame(flushInk);
}

function flushInk() {
  if (inkFrame) cancelAnimationFrame(inkFrame);
  inkFrame = 0;
  if (inkDirty) redraw();
}
function sizeInk() {
  if (!native) return;
  if (ink.width !== native.width) ink.width = native.width;
  if (ink.height !== native.height) ink.height = native.height;
}
function redraw() {
  sizeInk();
  inkDirty = false;
  context.clearRect(0, 0, ink.width, ink.height);
  if (!native) return;
  for (const mark of marks) paintMark(context, desktop, native, mark);
  if (drawing) paintMark(context, desktop, native, drawing);
  undo.disabled = !marks.length;
}

function undoMark() {
  if (busy || mode !== 'screenshot' || drawing) return;
  marks.pop();
  redraw();
}

function moveMark(event: PointerEvent) {
  if (!drawing || !native) return;
  const next = pixel(point(event), native);
  const last = drawing.points.at(-1) ?? next;
  if (last.x === next.x && last.y === next.y) return;
  const freehand = ['brush', 'eraser', 'mosaic'].includes(drawing.tool);
  if (freehand) {
    drawing.points.push(next);
    paintMark(context, desktop, native, drawing, drawing.points.length - 1);
  } else {
    drawing.points[1] = next;
    scheduleInk();
  }
}

function updateMagnifier(at: Point) {
  magnifier.hidden = mode !== 'screenshot' || busy || (!drag && !!native);
  if (magnifier.hidden || !desktop.width) return;
  const x = clamp(Math.floor((at.x * desktop.width) / innerWidth), 0, desktop.width - 1);
  const y = clamp(Math.floor((at.y * desktop.height) / innerHeight), 0, desktop.height - 1);
  magnifierContext.clearRect(0, 0, 11, 11);
  magnifierContext.drawImage(desktop, x - 5, y - 5, 11, 11, 0, 0, 11, 11);
  const rgb = magnifierContext.getImageData(5, 5, 1, 1).data;
  element('pixel-value').textContent =
    '#' +
    [...rgb.slice(0, 3)]
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  magnifier.style.left = `${at.x + 150 < innerWidth ? at.x + 18 : at.x - 140}px`;
  magnifier.style.top = `${at.y + 180 < innerHeight ? at.y + 18 : Math.max(0, at.y - 168)}px`;
}

function markSize() {
  return size.valueAsNumber;
}

function cancelText() {
  textPoint = null;
  textForm.hidden = true;
}

textForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = textInput.value.trim();
  if (textPoint && text)
    marks.push({ tool: 'text', points: [textPoint], size: markSize(), color, text });
  cancelText();
  redraw();
});

document.addEventListener('pointerdown', (event) => {
  if (
    busy ||
    !desktop.width ||
    event.button !== 0 ||
    (event.target as HTMLElement).closest('#toolbar, #text-mark')
  )
    return;
  const target = event.target as HTMLElement;
  const at = point(event);
  const inside = selection.contains(target);
  const edge = target.dataset.edge ?? null;
  if (native && inside && !edge && !spaceHeld && tool !== 'move' && mode === 'screenshot') {
    const start = pixel(at, native);
    if (tool === 'text') {
      textPoint = start;
      textInput.value = '';
      textForm.hidden = false;
      textForm.style.left = `${clamp(at.x, 4, innerWidth - textForm.offsetWidth - 4)}px`;
      textForm.style.top = `${clamp(at.y, 4, innerHeight - textForm.offsetHeight - 4)}px`;
      textInput.focus();
      return;
    }
    if (tool === 'marker') {
      const number = marks.filter((mark) => mark.tool === 'marker').length + 1;
      marks.push({ tool, points: [start], size: markSize(), color, text: String(number) });
      redraw();
      return;
    }
    flushInk();
    sizeInk();
    drawing = { tool, points: [start], size: markSize(), color };
  } else {
    drag = { start: at, original: inside ? local : null, edge };
    toolbar.hidden = true;
  }
  document.body.setPointerCapture(event.pointerId);
});
document.addEventListener('pointermove', (event) => {
  updateMagnifier(point(event));
  if (drawing) {
    moveMark(event);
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
    const left = drag.edge.includes('w') ? Math.min(at.x, old.x + old.width - 1) : old.x;
    const right = drag.edge.includes('e') ? Math.max(at.x, old.x + 1) : old.x + old.width;
    const top = drag.edge.includes('n') ? Math.min(at.y, old.y + old.height - 1) : old.y;
    const bottom = drag.edge.includes('s') ? Math.max(at.y, old.y + 1) : old.y + old.height;
    drawRegion({ x: left, y: top }, { x: right, y: bottom });
  } else {
    const x = clamp(old.x + at.x - drag.start.x, 0, innerWidth - old.width);
    const y = clamp(old.y + at.y - drag.start.y, 0, innerHeight - old.height);
    drawRegion({ x, y }, { x: x + old.width, y: y + old.height });
  }
});
function endPointer(event: PointerEvent) {
  if (drawing) {
    moveMark(event);
    if (drawing.points.length > 1) marks.push(drawing);
    drawing = null;
    flushInk();
    undo.disabled = !marks.length;
  }
  drag = null;
  magnifier.hidden = true;
  if (native) {
    toolbar.hidden = false;
    placeToolbar();
  }
}
document.addEventListener('pointerup', endPointer);
document.addEventListener('pointercancel', endPointer);

async function save() {
  if (!native || busy || textPoint) return;
  busy = true;
  magnifier.hidden = true;
  finish.disabled = true;
  captureMode.disabled = true;
  element('error').hidden = true;
  try {
    if (mode === 'recording') {
      await recordSelection(
        bridge,
        native,
        desktop.width,
        desktop.height,
        recordingBufferBytes,
        element<HTMLInputElement>('system').checked,
        element<HTMLInputElement>('microphone').checked,
        recordingQuality(quality.value),
      );
      return;
    }
    const output = document.createElement('canvas');
    const { x, y, width, height } = native;
    output.width = width;
    output.height = height;
    const target = output.getContext('2d', { colorSpace: 'srgb' })!;
    target.drawImage(desktop, x, y, width, height, 0, 0, width, height);
    flushInk();
    if (marks.length) target.drawImage(ink, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error(isEnglish ? 'Could not save screenshot.' : '无法保存截图。');
    await bridge.screenshot(await blob.arrayBuffer());
  } catch (error) {
    showError(error);
  } finally {
    busy = false;
    finish.disabled = false;
    captureMode.disabled = false;
  }
}
for (const name of tools) element(name).addEventListener('click', () => setTool(name));
for (const swatch of colors) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'swatch';
  button.style.background = swatch;
  button.title = swatch;
  button.setAttribute('aria-label', swatch);
  button.setAttribute('aria-pressed', String(swatch === color));
  button.addEventListener('click', () => {
    color = swatch;
    updateSizePreview();
    element('palette')
      .querySelectorAll('button')
      .forEach((item) => {
        item.setAttribute('aria-pressed', String(item === button));
      });
  });
  element('palette').append(button);
}
undo.addEventListener('click', undoMark);
finish.addEventListener('click', () => void save());
captureMode.addEventListener('click', () => {
  if (busy || !native) return;
  cancelText();
  element('error').hidden = true;
  setMode(mode === 'recording' ? 'screenshot' : 'recording');
});
function cancel() {
  if (!busy) void bridge.cancel().catch(showError);
}
element('cancel').addEventListener('click', cancel);
document.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  cancel();
});
selection.addEventListener('dblclick', () => {
  if (mode === 'screenshot' && tool !== 'text' && tool !== 'marker') void save();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (textPoint) cancelText();
    else cancel();
    return;
  }
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
  if (
    event.code === 'Space' &&
    !(event.target instanceof HTMLButtonElement && event.target.matches(':focus-visible'))
  ) {
    event.preventDefault();
    spaceHeld = true;
    updateSelectionCursor();
    return;
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && !event.shiftKey) {
    event.preventDefault();
    undoMark();
  } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    void save();
  } else if (native && !busy && event.key.startsWith('Arrow')) {
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    const x = clamp(
      native.x + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0),
      0,
      desktop.width - native.width,
    );
    const y = clamp(
      native.y + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0),
      0,
      desktop.height - native.height,
    );
    const sx = innerWidth / desktop.width;
    const sy = innerHeight / desktop.height;
    drawRegion(
      { x: x * sx, y: y * sy },
      { x: (x + native.width) * sx, y: (y + native.height) * sy },
    );
    placeToolbar();
  }
});
function clearSpace() {
  spaceHeld = false;
  updateSelectionCursor();
}
document.addEventListener('keyup', (event) => {
  if (event.code === 'Space') clearSpace();
});
window.addEventListener('blur', clearSpace);
void bridge
  .preview()
  .then(
    async ({
      frame,
      recordingBufferBytes: pendingBytes,
      mode,
      isEnglish: english,
      systemAudio,
    }) => {
      recordingBufferBytes = pendingBytes;
      isEnglish = english;
      for (const [id, names] of Object.entries(labels)) {
        const title = names[english ? 1 : 0];
        element(id).title =
          id === 'mosaic'
            ? english
              ? 'Mosaic · Drag to obscure part of the image'
              : '马赛克 · 拖动打码'
            : id === 'eraser'
              ? english
                ? 'Eraser · Remove annotations'
                : '橡皮 · 擦掉标注'
              : title;
        element(id).setAttribute('aria-label', title);
      }
      if (english) {
        document.documentElement.lang = 'en';
        element('hint').textContent = 'Drag to select · Esc to cancel';
        element('system-option').lastChild!.textContent = 'System audio';
        element('microphone').parentElement!.lastChild!.textContent = 'Microphone';
        textInput.setAttribute('aria-label', 'Annotation text');
        quality.setAttribute('aria-label', 'Recording quality');
        ['Original · 60 fps', 'High · 60 fps', 'Compact · 30 fps'].forEach((label, i) => {
          quality.options[i]!.text = label;
        });
      }
      element('system-option').hidden = !systemAudio;
      await paintCaptureFrame(desktop, frame);
      setMode(mode);
    },
  )
  .catch(showError);

import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PhotoPreviewFrame } from './PhotoPreviewFrame';

function expectOffset(frame: HTMLElement, x: number, y: number) {
  const [left, top] = frame.style.transform.match(/-?[0-9.]+/g)!.map(Number);
  expect(left).toBeCloseTo(x);
  expect(top).toBeCloseTo(y);
}
function setup(cropping = false) {
  const onCrop = vi.fn();
  const { container } = render(
    <PhotoPreviewFrame width={400} height={240} cropping={cropping} enabled>
      <canvas onPointerDown={onCrop} />
    </PhotoPreviewFrame>,
  );
  const area = container.firstElementChild as HTMLElement;
  const frame = area.firstElementChild as HTMLElement;
  area.setPointerCapture = vi.fn();
  vi.spyOn(area, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 240));
  const pointer = (type: string, x: number, y: number, altKey = false) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, altKey });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    fireEvent(frame.firstElementChild!, event);
  };
  fireEvent.wheel(area, { deltaY: -Math.log(2) / 0.002, clientX: 250, clientY: 120 });
  return { area, frame, pointer, onCrop };
}

it('anchors zoom to the cursor and includes the release point after coalesced moves', () => {
  const { area, frame, pointer } = setup();
  expect(frame.style.width).toBe('800px');
  expect(frame.style.transform).toBe('translate(-50px, 0px)');
  pointer('pointerdown', 250, 120);
  pointer('pointermove', 260, 125);
  pointer('pointerup', 298, 152);
  pointer('pointermove', 350, 170);
  expectOffset(frame, -2, 32);
  fireEvent.wheel(area, { deltaY: 1000 });
  expect(frame.style.width).toBe('400px');
  expect(frame.style.transform).toBe('translate(0px, 0px)');
});

it('keeps normal crop gestures and uses Alt-drag to inspect without changing the crop', () => {
  const { pointer, frame, onCrop } = setup(true);
  pointer('pointerdown', 230, 120);
  pointer('pointerup', 290, 150);
  expect(onCrop).toHaveBeenCalledOnce();
  pointer('pointerdown', 230, 120, true);
  pointer('pointermove', 290, 150, true);
  pointer('pointerup', 290, 150, true);
  expect(onCrop).toHaveBeenCalledOnce();
  expectOffset(frame, 10, 30);
  fireEvent.click(screen.getByRole('button', { name: /适应窗口/ }));
  expect(frame.style.width).toBe('400px');
});

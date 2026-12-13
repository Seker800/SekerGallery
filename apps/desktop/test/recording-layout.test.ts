import { expect, it } from 'vitest';
import {
  readRecordingRegion,
  recordingControls,
  toDisplayRegion,
} from '../src/main/recording-layout';

const display = { x: -1440, y: 0, width: 1440, height: 900 };
const work = { ...display, y: 28, height: 844 };

it('rejects a renderer selection outside the frozen capture frame', () => {
  const frame = { width: 400, height: 300 };
  expect(readRecordingRegion({ x: 399, y: 20, width: 2, height: 9 }, frame)).toBeNull();
  expect(readRecordingRegion({ x: 1.5, y: 20, width: 2, height: 9 }, frame)).toBeNull();
  expect(readRecordingRegion({ x: 399, y: 20, width: 1, height: 9 }, frame)).toEqual({
    x: 399,
    y: 20,
    width: 1,
    height: 9,
  });
});

it('rounds the recording bounds outward on a Retina display with a negative origin', () => {
  expect(
    toDisplayRegion({ x: 301, y: 201, width: 602, height: 402 }, display, {
      width: 2880,
      height: 1800,
    }),
  ).toEqual({ x: -1290, y: 100, width: 302, height: 202 });
});

it('places stop controls outside the recording on the same display when possible', () => {
  const crop = { x: -900, y: 100, width: 700, height: 400 };
  const control = recordingControls(crop, [work]);
  expect(control?.y).toBeGreaterThanOrEqual(crop.y + crop.height);
});

it('uses another display for a full-screen crop and otherwise leaves stopping to the system menu', () => {
  const adjacent = { x: 0, y: 28, width: 1280, height: 700 };
  expect(recordingControls(display, [work, adjacent])?.x).toBeGreaterThanOrEqual(0);
  expect(recordingControls(display, [work])).toBeNull();
});

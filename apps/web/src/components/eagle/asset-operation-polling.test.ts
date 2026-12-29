import { expect, it } from 'vitest';
import { createOperationPollSchedule } from './asset-operation-polling';

it('backs off unchanged work, immediately follows new progress and leaves idle work quiet', () => {
  const poll = createOperationPollSchedule();
  const running = [{ id: 'send', completed: 0, queued: 20, running: 1, failed: 0, cancelled: 0 }];
  expect(poll(running, false, 0, 0)).toBe(5000);
  expect(poll(running, false, 0, 11000)).toBe(5000);
  expect(poll(running, false, 0, 31000)).toBe(10000);
  expect(poll([{ ...running[0]!, completed: 1 }], false, 0, 32000)).toBe(5000);
  expect(poll([], false, 0, 33000)).toBe(false);
  expect(poll([], true, 0, 34000)).toBe(5000);
  expect(poll([], true, 1, 35000)).toBe(5000);
  expect(poll([], true, 1, 35500)).toBe(5000);
  expect(poll([], true, 2, 36000)).toBe(10000);
  expect(poll([], true, 3, 37000)).toBe(20000);
  expect(poll(running, false, 0, 38000)).toBe(5000);
});

it('checks a stalled local batch twice early without bypassing backoff', () => {
  const poll = createOperationPollSchedule();
  const row = { id: 'move', completed: 0, queued: 127, running: 1, failed: 0, cancelled: 0 };
  expect(poll([row], true, 0, 400)).toBe(1000);
  expect(poll([row], true, 0, 420)).toBe(1000);
  expect(poll([row], true, 0, 1420)).toBe(2500);
  expect(poll([row], true, 0, 3930)).toBe(5000);
  expect(poll([], false, 0, 5000)).toBe(false);
  expect(poll([row], true, 1, 5700)).toBe(5000);
  expect(poll([row], false, 0, 6100)).toBe(5000);
  expect(poll([row], true, 0, 7000)).toBe(1000);
});

it('does not put a moving batch back on a five-second interval when a change read arrives just before completion', () => {
  const poll = createOperationPollSchedule();
  const sample = (at: number, completed: number) =>
    poll(
      [{ id: 'move', completed, queued: 127 - completed, running: 1, failed: 0, cancelled: 0 }],
      true,
      0,
      at,
    );
  sample(400, 5);
  sample(1400, 32);
  sample(3300, 99);
  expect(sample(4200, 127)).toBeLessThanOrEqual(1000);
  expect(sample(6000, 127)).toBe(5000);
});

import { expect, it } from 'vitest';
import { permitsCapturePermission } from '../src/shared/capture-permissions';

it('allows Electron 43 display requests without opening the microphone or camera', () => {
  const active = { granted: false, microphone: false };
  expect(permitsCapturePermission(active, 'media', [])).toBe(true);
  expect(permitsCapturePermission(active, 'display-capture', [])).toBe(true);
  expect(permitsCapturePermission(active, 'media', ['audio'])).toBe(false);
  expect(permitsCapturePermission(active, 'media', ['video'])).toBe(false);
  expect(permitsCapturePermission({ ...active, granted: true }, 'media', [])).toBe(false);
});

it('grants only explicitly enabled microphone access during recording', () => {
  const active = { granted: true, microphone: true };
  expect(permitsCapturePermission(active, 'media', ['audio'])).toBe(true);
  expect(permitsCapturePermission(active, 'media', ['audio', 'video'])).toBe(false);
  expect(permitsCapturePermission(active, 'notifications', [])).toBe(false);
});

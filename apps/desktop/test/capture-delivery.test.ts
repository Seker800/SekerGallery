import { describe, expect, it } from 'vitest';
import { captureCookieFingerprint, canDeliverCapture } from '../src/main/capture-delivery';
import { screenshotAccelerators } from '../src/main/capture-shortcuts';

const identity = { deploymentId: 'deployment', ownerId: 'owner-a' };
const credentials = { identity, cookie: 'session-a', origin: 'https://library.example' };

describe('desktop capture delivery', () => {
  it('resumes a previously bound capture only for its original verified account', () => {
    expect(canDeliverCapture({ identity }, credentials)).toBe(true);
    expect(
      canDeliverCapture(
        { identity },
        {
          ...credentials,
          identity: { ...identity, ownerId: 'owner-b' },
        },
      ),
    ).toBe(false);
  });

  it('does not assign a signed-out capture when any account signs in', () => {
    const pending = { origin: credentials.origin, deploymentId: identity.deploymentId };
    expect(canDeliverCapture({ pending }, credentials)).toBe(false);
    expect(
      canDeliverCapture(
        { pending },
        {
          ...credentials,
          identity: { ...identity, ownerId: 'owner-b' },
        },
      ),
    ).toBe(false);
    expect(
      canDeliverCapture(
        { pending },
        {
          ...credentials,
          identity: { ...identity, deploymentId: 'other-library' },
        },
      ),
    ).toBe(false);
  });

  it('does not assign an unverified signed-in capture to a subsequent account', () => {
    const pending = {
      origin: credentials.origin,
      cookieFingerprint: captureCookieFingerprint(credentials.cookie),
    };
    expect(canDeliverCapture({ pending }, credentials)).toBe(true);
    expect(canDeliverCapture({ pending }, { ...credentials, cookie: 'session-b' })).toBe(false);
    expect(canDeliverCapture({}, credentials)).toBe(false);
  });
});

describe('desktop capture shortcuts', () => {
  it('supports both macOS modifier layouts and the normal Windows default', () => {
    expect(screenshotAccelerators('darwin', 'A')).toEqual(['Control+Alt+A', 'Command+Alt+A']);
    expect(screenshotAccelerators('win32', 'A')).toEqual(['Control+Alt+A']);
  });

  it('uses the same modifier layouts with a user-selected key', () => {
    expect(screenshotAccelerators('darwin', 'F8')).toEqual(['Control+Alt+F8', 'Command+Alt+F8']);
  });
});

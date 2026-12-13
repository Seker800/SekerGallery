import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { screenshotKeys, type ScreenshotKey } from './capture-shortcuts';

interface CapturePreferences {
  screenshotKey: ScreenshotKey;
  launchAtLogin: boolean | null;
  introduced: boolean;
}

export function openCapturePreferences(directory: string) {
  const location = path.join(directory, 'capture-preferences.json');
  let value: CapturePreferences = { screenshotKey: 'A', launchAtLogin: null, introduced: false };
  try {
    const previous = (JSON.parse(readFileSync(location, 'utf8')) ??
      {}) as Partial<CapturePreferences>;
    value = {
      screenshotKey: screenshotKeys.find((key) => key === previous.screenshotKey) ?? 'A',
      launchAtLogin: typeof previous.launchAtLogin === 'boolean' ? previous.launchAtLogin : null,
      introduced: previous.introduced === true,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !(error instanceof SyntaxError)) {
      throw error;
    }
  }
  return {
    get current() {
      return value;
    },
    update(change: Partial<CapturePreferences>) {
      const next = { ...value, ...change };
      const temporary = `${location}.tmp`;
      mkdirSync(directory, { recursive: true });
      writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
      renameSync(temporary, location);
      value = next;
    },
  };
}

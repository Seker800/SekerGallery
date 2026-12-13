import { readFile, rename, writeFile } from 'node:fs/promises';
import { readAuthenticatedIdentity, type AuthenticatedIdentity } from './authenticated-owner';
import { captureCookieFingerprint } from './capture-delivery';
import {
  configuredSlots,
  connectionUrl,
  type DesktopConnectionSettings,
} from './connection-config';

interface Binding {
  identity: AuthenticatedIdentity;
  origin: string;
  access: string;
  refresh: string | null;
}

export class CaptureLocalSession {
  private binding: Promise<Binding | null>;
  private saving = Promise.resolve();

  constructor(private readonly filename: string) {
    this.binding = this.read();
  }

  private async read(): Promise<Binding | null> {
    const value = await readFile(this.filename, 'utf8')
      .then((data) => JSON.parse(data) as Partial<Binding> | null)
      .catch(() => null);
    const identity = readAuthenticatedIdentity({
      user: { id: value?.identity?.ownerId },
      desktopCache: { deploymentId: value?.identity?.deploymentId },
    });
    if (!identity || typeof value?.origin !== 'string' || typeof value.access !== 'string')
      return null;
    return { identity, origin: value.origin, access: value.access, refresh: value.refresh ?? null };
  }

  async remember(
    origin: string,
    identity: AuthenticatedIdentity,
    access: string,
    refresh: string | null,
  ) {
    const next = {
      identity,
      origin,
      access: captureCookieFingerprint(access),
      refresh: refresh && captureCookieFingerprint(refresh),
    };
    this.binding = Promise.resolve(next);
    this.saving = this.saving
      .then(async () => {
        if ((await this.binding) !== next) return;
        const temporary = this.filename + '.new';
        await writeFile(temporary, JSON.stringify(next), { mode: 0o600 });
        await rename(temporary, this.filename);
      })
      .catch(() => {
        // The verified account remains available for this running app.
      });
    await this.saving;
  }

  async offlineOrigin(settings: DesktopConnectionSettings) {
    const binding = await this.binding;
    if (!binding || binding.identity.deploymentId !== settings.deploymentId) return null;
    const slots = settings.mode === 'AUTO' ? configuredSlots(settings) : [settings.mode];
    return slots.some((slot) => connectionUrl(settings, slot) === binding.origin)
      ? binding.origin
      : null;
  }

  async resolve(origin: string, access: string | null, refresh: string | null) {
    const binding = await this.binding;
    if (!binding || binding.origin !== origin) return null;
    if (access)
      return binding.access === captureCookieFingerprint(access) ? binding.identity : null;
    return refresh && binding.refresh === captureCookieFingerprint(refresh)
      ? binding.identity
      : null;
  }
}

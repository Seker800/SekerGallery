import { createHash } from 'node:crypto';
import type { AuthenticatedIdentity } from './authenticated-owner';
import { sameAccount, type CaptureCredentials } from './capture-upload';

export interface CaptureDelivery {
  identity?: AuthenticatedIdentity;
  pending?: { origin: string; deploymentId?: string; cookieFingerprint?: string };
}

export function captureCookieFingerprint(cookie: string) {
  return createHash('sha256').update(cookie).digest('hex');
}

export function canDeliverCapture(delivery: CaptureDelivery, auth: CaptureCredentials) {
  if (delivery.identity) return sameAccount(delivery.identity, auth.identity);
  const pending = delivery.pending;
  return (
    !!pending &&
    pending.origin === auth.origin &&
    (!pending.deploymentId || pending.deploymentId === auth.identity.deploymentId) &&
    pending.cookieFingerprint === captureCookieFingerprint(auth.cookie)
  );
}

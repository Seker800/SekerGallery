import {
  ObjectUploadUrlError,
  resolveObjectUploadUrl as resolveTrustedUploadUrl,
} from '@sekereagle/library-core';
import { t } from '../i18n';

export function resolveObjectUploadUrl(uploadUrl: string, browserOrigin: string): string {
  try {
    return resolveTrustedUploadUrl(uploadUrl, browserOrigin);
  } catch (error) {
    if (error instanceof ObjectUploadUrlError)
      throw new Error(t(error.messageKey), { cause: error });
    throw error;
  }
}

import type { LibraryMode } from '@sekereagle/library-core';
import { t } from '../i18n';

export function libraryLabel(mode: LibraryMode) {
  return { MATERIAL: t('素材'), PHOTO: t('照片'), WORKS: t('作品'), TEMPORARY: t('临时') }[mode];
}

export function librarySendLabel(mode: LibraryMode) {
  return {
    MATERIAL: t('发送到素材'),
    PHOTO: t('发送到照片'),
    WORKS: t('发送到作品'),
    TEMPORARY: t('发送到临时'),
  }[mode];
}

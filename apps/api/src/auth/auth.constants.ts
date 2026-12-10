import type { LibraryMode } from '@sekereagle/library-core';

export const ACCESS_COOKIE_NAME = 'sekereagle_access';
export const REFRESH_COOKIE_NAME = 'sekereagle_refresh';
export const PRIVACY_VISIBILITY_COOKIE_NAME = 'sekereagle_privacy_visibility';
export const PAT_PREFIX = 'sea_pat_';

export const PHOTO_PRIVACY_VISIBILITY_COOKIE_NAME = 'sekereagle_photo_privacy_visibility';

export const LIBRARY_PRIVACY_COOKIES = {
  MATERIAL: PRIVACY_VISIBILITY_COOKIE_NAME,
  PHOTO: PHOTO_PRIVACY_VISIBILITY_COOKIE_NAME,
  WORKS: 'sekereagle_works_privacy_visibility',
  TEMPORARY: 'sekereagle_temporary_privacy_visibility',
} as const satisfies Record<LibraryMode, string>;

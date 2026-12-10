import { LIBRARY_ROUTE, type LibraryMode } from '@sekereagle/library-core';

export type { LibraryMode } from '@sekereagle/library-core';

/** Explicit immutable request scope; authentication remains shared. */
export function libraryApiPath(path: string, libraryMode: LibraryMode): string {
  if (libraryMode === 'MATERIAL') return path;
  const route = LIBRARY_ROUTE[libraryMode];
  const processing = libraryMode === 'PHOTO' ? 'photo-processing' : `${route}-processing`;
  return path
    .replace(/^\/api\/auth\/privacy-visibility(?=$|\?)/, `/api/${route}/privacy-visibility`)
    .replace(/^\/api\/admin\/eagle-processing(?=$|[/?])/, `/api/admin/${processing}`)
    .replace(/^\/api\/eagle(?=$|[/?])/, `/api/${route}`);
}

export const LIBRARY_MODES = ['MATERIAL', 'PHOTO', 'WORKS', 'TEMPORARY'] as const;
export type LibraryMode = (typeof LIBRARY_MODES)[number];

export interface LibraryScope {
  readonly ownerId: string;
  readonly libraryMode: LibraryMode;
}

export const LIBRARY_ROUTE = {
  MATERIAL: 'eagle',
  PHOTO: 'photos',
  WORKS: 'works',
  TEMPORARY: 'temporary',
} as const satisfies Record<LibraryMode, string>;

export function defaultLibraryTransferTarget(source: LibraryMode): LibraryMode {
  return source === 'MATERIAL' ? 'PHOTO' : 'MATERIAL';
}

export function libraryModeForRoute(route: string): LibraryMode | undefined {
  return LIBRARY_MODES.find((mode) => LIBRARY_ROUTE[mode] === route);
}

export function isLibraryMode(value: unknown): value is LibraryMode {
  return LIBRARY_MODES.some((mode) => mode === value);
}

export function parseLibraryMode(value: unknown): LibraryMode {
  if (value === undefined) return 'MATERIAL';
  if (isLibraryMode(value)) return value;
  throw new Error('Invalid library mode');
}

export function createLibraryScope(
  ownerId: string,
  libraryMode: LibraryMode = 'MATERIAL',
): LibraryScope {
  if (!ownerId.trim()) throw new Error('Library owner is required');
  return Object.freeze({ ownerId, libraryMode: parseLibraryMode(libraryMode) });
}

export function libraryScopeKey(scope: LibraryScope): string {
  return JSON.stringify([scope.ownerId, scope.libraryMode]);
}

export function sameLibraryScope(left: LibraryScope, right: LibraryScope): boolean {
  return left.ownerId === right.ownerId && left.libraryMode === right.libraryMode;
}

export { suggestPhotoGroups } from './photo-grouping';
export * from './media-formats';
export * from './upload-policy';
export * from './object-keys';
export * from './timeline';

export * from './photo-edit-recipe';
export * from './photo-edit-advanced';
export * from './photo-capture-metadata';
export * from './task-scheduling';
export * from './task-retry';
export * from './photo-statistics-lens';
export * from './asset-operations';

export * from './compute-runtime';
export * from './task-engine';
export * from './media-task-lifecycle';

export * from './photo-face-contract';

export * from './browse-media';
export * from './duplicates';
export * from './perceptual-hash';

export * from './media-job-contract';

export * from './color-search';
export * from './color-palette';

export * from './workspace-changes';

export { ObjectUploadUrlError, resolveObjectUploadUrl } from './object-upload-url';

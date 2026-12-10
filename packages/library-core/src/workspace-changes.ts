import { isLibraryMode, type LibraryMode } from './index';
/** Invalidation hints; canonical data is always read through its original capability. */
export const WORKSPACE_CHANGE_CHANNEL = 'sekereagle_workspace_changes';
export const WORKSPACE_CHANGE_KINDS = [
  'ASSETS',
  'LABELS',
  'PEOPLE',
  'MAP',
  'FOLDERS',
  'RECOMMENDATIONS',
  'OPERATIONS',
  'TASKS',
  'SETTINGS',
  'AGENT',
] as const;
export type WorkspaceChangeKind = (typeof WORKSPACE_CHANGE_KINDS)[number];
export type WorkspaceChangeEvent = {
  ownerId: string;
  libraryMode: LibraryMode;
  kinds: readonly WorkspaceChangeKind[];
  public: boolean;
};
export interface WorkspaceChanges {
  health?: { worker: 'ONLINE' | 'OFFLINE'; embedding: 'READY' | 'UNKNOWN' | 'OFFLINE' | 'DRIFTED' };
  epoch: string;
  scopes: Record<LibraryMode, Record<WorkspaceChangeKind, string>>;
}
export function parseWorkspaceChange(value: string): WorkspaceChangeEvent | null {
  try {
    const event = JSON.parse(value) as WorkspaceChangeEvent;
    return typeof event.ownerId === 'string' &&
      !!event.ownerId &&
      isLibraryMode(event.libraryMode) &&
      typeof event.public === 'boolean' &&
      Array.isArray(event.kinds) &&
      event.kinds.length > 0 &&
      event.kinds.every((kind) => WORKSPACE_CHANGE_KINDS.some((known) => known === kind))
      ? event
      : null;
  } catch {
    return null;
  }
}

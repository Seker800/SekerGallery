import {
  LIBRARY_MODES,
  WORKSPACE_CHANGE_KINDS,
  type LibraryMode,
  type WorkspaceChangeKind,
  type WorkspaceChanges,
} from '@sekereagle/library-core';
import {
  eagleAssetListFilters,
  eagleQuerySection,
  libraryQueryModeForOwner,
  isEagleTaskCenterKey,
} from './eagle-query-key-shape';

const PRIVACY_COMMAND_TYPES = new Set([
  'PRIVACY_SETTINGS',
  'VECTOR_REVIEW',
  'PHOTO_PERSON_PRIVACY',
  'PHOTO_PEOPLE_MERGE',
  'PHOTO_PEOPLE_MERGE_SELECTED',
  'PHOTO_PEOPLE_REVIEW',
  'PHOTO_FACE_REASSIGN',
  'PHOTO_FACE_BATCH',
]);

// Tag commands supply the actual visibility change in their receipt.
export function requiresPrivacyCacheClear(
  commandType: string | undefined,
  privacyChanged: boolean | undefined,
) {
  return (
    privacyChanged === true || (commandType !== undefined && PRIVACY_COMMAND_TYPES.has(commandType))
  );
}

export function commandRefreshKinds(commandType: string): WorkspaceChangeKind[] {
  const recommendations =
    commandType.startsWith('VECTOR_') ||
    [
      'ASSET_TAGS',
      'ASSET_TAGS_REPLACE',
      'TAG_UPDATE',
      'TAG_DELETE',
      'TAG_GROUP_DELETE',
      'PRIVACY_SETTINGS',
    ].includes(commandType);
  const tasks =
    commandType.startsWith('PROCESSING_') ||
    commandType.startsWith('VECTOR_') ||
    commandType.startsWith('TASK_FAMILY_') ||
    commandType === 'BATCH_EDIT_RENDER' ||
    commandType === 'PHOTO_PEOPLE_SCAN';
  const kinds: WorkspaceChangeKind[] = [
    ...(recommendations ? ['RECOMMENDATIONS' as const] : []),
    ...(tasks ? ['TASKS' as const] : []),
  ];
  return kinds;
}

const resources: Record<WorkspaceChangeKind, readonly string[]> = {
  ASSETS: [
    'assets',
    'asset-detail',
    'statistics',
    'timeline',
    'photography-facets',
    'duplicates',
    'stack-asset',
  ],
  LABELS: ['manual-tags', 'manual-tag-groups', 'ai-tags'],
  PEOPLE: ['people', 'people-summary', 'people-merge-targets', 'person-review', 'person-faces'],
  MAP: ['map', 'map-photos'],
  FOLDERS: ['smart-folders'],
  RECOMMENDATIONS: ['vector-summary'],
  OPERATIONS: ['operations'],
  TASKS: ['processing', 'vector-processing'],
  SETTINGS: ['processing', 'vector-processing'],
  AGENT: ['agent'],
};

/** Build the dependency sets once per snapshot, before traversing cached queries. */
export function workspaceRefreshFilter(
  ownerId: string,
  previous: WorkspaceChanges | undefined,
  next: WorkspaceChanges,
) {
  const changed = new Map<
    LibraryMode,
    { sections: Set<string>; tasks: boolean; folders: boolean }
  >();
  const reset = !previous || previous.epoch !== next.epoch;
  const healthChanged = previous && JSON.stringify(previous.health) !== JSON.stringify(next.health);
  for (const mode of LIBRARY_MODES) {
    const kinds = WORKSPACE_CHANGE_KINDS.filter(
      (kind) =>
        reset ||
        (kind === 'TASKS' && healthChanged) ||
        previous.scopes[mode]?.[kind] !== next.scopes[mode]?.[kind],
    );
    if (!kinds.length) continue;
    changed.set(mode, {
      sections: new Set(kinds.flatMap((kind) => resources[kind])),
      tasks: kinds.some((kind) => kind === 'TASKS' || kind === 'SETTINGS' || kind === 'AGENT'),
      folders: kinds.includes('FOLDERS'),
    });
  }
  if (!changed.size) return null;
  return (key: readonly unknown[]) => {
    const mode = libraryQueryModeForOwner(key, ownerId);
    if (!mode) return false;
    const scope = changed.get(mode);
    if (!scope) return false;
    if (isEagleTaskCenterKey(key, ownerId, mode)) return scope.tasks;
    const section = eagleQuerySection(key);
    return (
      !!section &&
      (scope.sections.has(section) ||
        (scope.folders && Boolean(eagleAssetListFilters(key)?.smartFolderId)))
    );
  };
}

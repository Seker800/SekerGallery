import { expect, it } from 'vitest';
import { LIBRARY_MODES, type WorkspaceChanges } from '@sekereagle/library-core';
import {
  workspaceRefreshFilter,
  commandRefreshKinds,
  requiresPrivacyCacheClear,
} from './workspace-refresh-policy';
import { createEagleQueryKeys } from '../components/eagle/eagle-query-keys';

const baseline = {
  epoch: 'same',
  scopes: { MATERIAL: {}, PHOTO: {}, WORKS: {}, TEMPORARY: {} },
} as WorkspaceChanges;
it('applies simultaneous changes once per matching owner, mode and resource', () => {
  const changed = workspaceRefreshFilter('owner', baseline, {
    epoch: 'same',
    scopes: {
      MATERIAL: { LABELS: '1' },
      PHOTO: { PEOPLE: '1' },
      WORKS: { FOLDERS: '1' },
      TEMPORARY: { AGENT: '1' },
    },
  } as WorkspaceChanges)!;
  for (const mode of LIBRARY_MODES) {
    const keys = createEagleQueryKeys('owner', mode);
    expect(changed(keys.manualTags)).toBe(mode === 'MATERIAL');
    expect(changed(keys.photoPeople)).toBe(mode === 'PHOTO');
    expect(changed(keys.taskCenter)).toBe(mode === 'TEMPORARY');
    expect(changed(keys.assetList('ACTIVE', { smartFolderId: 'album' }))).toBe(mode === 'WORKS');
    expect(changed(keys.assetList('ACTIVE', {}))).toBe(false);
    expect(changed(createEagleQueryKeys('other', mode).manualTags)).toBe(false);
  }
  expect(changed(['outside', 'owner', 'MATERIAL', 'manual-tags'])).toBe(false);
  expect(changed(['task-center', 'owner', 'UNREGISTERED'])).toBe(false);
});
it('distinguishes unchanged, health-only and reset snapshots', () => {
  expect(workspaceRefreshFilter('owner', baseline, baseline)).toBeNull();
  const health = workspaceRefreshFilter('owner', baseline, {
    ...baseline,
    health: { worker: 'OFFLINE', embedding: 'UNKNOWN' },
  })!;
  const reset = workspaceRefreshFilter('owner', baseline, { ...baseline, epoch: 'new' })!;
  for (const mode of LIBRARY_MODES) {
    const keys = createEagleQueryKeys('owner', mode);
    expect(health(keys.taskCenter)).toBe(true);
    expect(health(keys.assets)).toBe(false);
    expect(reset(keys.assets)).toBe(true);
    expect(reset(keys.taskCenter)).toBe(true);
    expect(reset(createEagleQueryKeys('other', mode).taskCenter)).toBe(false);
  }
});
it('keeps completion counters independent from visibility invalidation', () => {
  expect(commandRefreshKinds('ASSET_TAGS')).toEqual(['RECOMMENDATIONS']);
  expect(commandRefreshKinds('VECTOR_REVIEW')).toEqual(['RECOMMENDATIONS', 'TASKS']);
  expect(commandRefreshKinds('BATCH_EDIT_RENDER')).toEqual(['TASKS']);
  expect(requiresPrivacyCacheClear('ASSET_TAGS', false)).toBe(false);
  expect(requiresPrivacyCacheClear('ASSET_TAGS', true)).toBe(true);
  expect(requiresPrivacyCacheClear('PHOTO_PEOPLE_MERGE', undefined)).toBe(true);
});

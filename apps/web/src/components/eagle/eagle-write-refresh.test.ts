import { expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createEagleQueryKeys } from './eagle-query-keys';
import {
  refreshAfterNewAsset,
  refreshChangedMembership,
  refreshEagleAssetRelations,
} from './eagle-write-refresh';
import { makeEagleAsset } from '../../test/eagle-fixtures';
it.each(['MATERIAL', 'PHOTO', 'WORKS', 'TEMPORARY'] as const)(
  'relationship writes refresh tag-sensitive membership and counts in %s',
  async (mode) => {
    const client = new QueryClient();
    const keys = createEagleQueryKeys('owner', mode);
    const affected = [
      keys.assetList('ACTIVE', { manualTagIds: ['t'] }),
      keys.assetList('ACTIVE', { search: 'sunset' }),
      keys.assetDetail('a', 'ACTIVE'),
      keys.manualTags,
      keys.manualTagGroups,
      keys.smartFolders,
      [...keys.root, 'vector-summary'],
    ];
    const unaffected = [
      keys.assetList('ACTIVE', {}),
      keys.assetList('PRIVATE', { rating: 0 }),
      keys.assetDetail('b', 'ACTIVE'),
    ];
    [...affected, ...unaffected].forEach((key) => client.setQueryData(key, makeEagleAsset()));
    const otherOwner = createEagleQueryKeys('other', mode).assetList('ACTIVE', {
      manualTagIds: ['t'],
    });
    const otherMode = createEagleQueryKeys(
      'owner',
      mode === 'MATERIAL' ? 'PHOTO' : 'MATERIAL',
    ).assetList('ACTIVE', { manualTagIds: ['t'] });
    [otherOwner, otherMode].forEach((key) => client.setQueryData(key, makeEagleAsset()));
    await refreshEagleAssetRelations(client, keys, ['a']);
    affected.forEach((key) => expect(client.getQueryState(key)?.isInvalidated).toBe(true));
    unaffected.forEach((key) => expect(client.getQueryState(key)?.isInvalidated).toBe(false));
    [otherOwner, otherMode].forEach((key) =>
      expect(client.getQueryState(key)?.isInvalidated).toBe(false),
    );
    client.clear();
  },
);
it('marks inactive cached lists stale when a new asset is published', async () => {
  const client = new QueryClient();
  const keys = createEagleQueryKeys('owner', 'MATERIAL');
  const inactive = keys.assetList('ACTIVE', { search: 'sunset' });
  client.setQueryData(inactive, makeEagleAsset());
  await refreshAfterNewAsset(client, keys);
  expect(client.getQueryState(inactive)?.isInvalidated).toBe(true);
  client.clear();
});

it('desktop invalidation failure cannot prevent query refresh', async () => {
  const client = new QueryClient(),
    keys = createEagleQueryKeys('owner');
  client.setQueryData(keys.manualTags, []);
  vi.stubGlobal('sekerDesktop', {
    version: 1,
    createMediaUrl: vi.fn(),
    getCacheStatus: vi.fn(),
    setCacheLimitGiB: vi.fn(),
    clearCache: vi.fn(),
    invalidateAsset: vi.fn().mockRejectedValue(new Error('disk failure')),
  });
  try {
    await expect(refreshEagleAssetRelations(client, keys, ['a'])).rejects.toThrow('disk failure');
    expect(client.getQueryState(keys.manualTags)?.isInvalidated).toBe(true);
  } finally {
    vi.unstubAllGlobals();
    client.clear();
  }
});

it('refetches each affected mounted view once and leaves unrelated views warm', async () => {
  const client = new QueryClient();
  const keys = createEagleQueryKeys('A', 'WORKS');
  const reads: string[] = [];
  const views = {
    rating: keys.assetList('ACTIVE', { rating: 0 }),
    search: keys.assetList('ACTIVE', { search: 'x' }),
    tags: keys.assetList('ACTIVE', { manualTagIds: ['t'] }),
    plain: keys.assetList('ACTIVE', {}),
    folder: keys.assetList('ACTIVE', { smartFolderId: 'x' }),
    otherOwner: createEagleQueryKeys('B', 'WORKS').assetList('ACTIVE', { rating: 1 }),
    otherLibrary: createEagleQueryKeys('A', 'PHOTO').assetList('ACTIVE', { search: 'x' }),
    counts: keys.libraryCounts,
    detail: keys.assetDetail('a', 'ACTIVE'),
    unrelatedDetail: keys.assetDetail('b', 'ACTIVE'),
  };
  const subscriptions = Object.entries(views).map(([name, queryKey]) =>
    new QueryObserver(client, {
      queryKey,
      initialData: 1,
      staleTime: Infinity,
      queryFn: async () => {
        reads.push(name);
        return 2;
      },
    }).subscribe(() => {}),
  );
  try {
    await refreshChangedMembership(client, keys, 'rating');
    expect(reads.splice(0).sort()).toEqual(['folder', 'rating']);
    await refreshChangedMembership(client, keys, 'metadata');
    expect(reads.splice(0).sort()).toEqual(['folder', 'search']);
    await refreshEagleAssetRelations(client, keys, ['a']);
    expect(reads.splice(0).sort()).toEqual(['detail', 'folder', 'search', 'tags']);
    await refreshEagleAssetRelations(client, keys, ['a'], { refreshLists: true });
    expect(reads.sort()).toEqual(['detail', 'folder', 'plain', 'rating', 'search', 'tags']);
  } finally {
    subscriptions.forEach((unsubscribe) => unsubscribe());
    client.clear();
  }
});

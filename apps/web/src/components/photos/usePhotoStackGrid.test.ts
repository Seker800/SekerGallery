import { QueryClient } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeEagleAsset } from '../../test/eagle-fixtures';
import { getEagleWorkspaceCache } from '../eagle/eagle-workspace-cache';
import { useLibraryGridAssets } from '../eagle/useLibraryGridAssets';
import { usePhotoStackGrid } from './usePhotoStackGrid';

it('deduplicates overlapping pages and replaces hidden stack covers without another fetch', () => {
  const client = new QueryClient();
  const cache = getEagleWorkspaceCache(client, 'owner', 'PHOTO');
  const items = ['a', 'b', 'c'].map((id) => makeEagleAsset({ id }));
  cache.store.upsertMany(items);
  const stack = {
    id: 'stack',
    assetIds: ['a', 'b', 'c'],
    cover: items[0],
    bestAssetId: 'a',
    bestSelectedByUser: false,
    hasEditedMember: false,
  };
  const pages = [
    ['a', 'b'],
    ['b', 'c'],
  ].map((assetIds) => ({
    assetIds,
    photoStacks: [stack],
    nextCursor: null,
    colorCoverage: null,
  }));
  const hook = renderHook(() => {
    const grid = useLibraryGridAssets(cache, pages, 'ACTIVE');
    return { ...grid, ...usePhotoStackGrid(cache, pages, grid) };
  });
  expect(hook.result.current.loadedAssets.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  expect(hook.result.current.photoStacks).toHaveLength(1);
  const before = hook.result.current;
  act(() => cache.beginOperation('tag', 'METADATA_COMMAND', ['b']));
  act(() => cache.operations.uncertain('tag', 'waiting'));
  act(() => cache.operations.dismiss('tag'));
  expect(hook.result.current.operationRevision).toBeGreaterThan(before.operationRevision);
  expect(hook.result.current.loadedAssets).toBe(before.loadedAssets);
  expect(hook.result.current.photoStacks).toBe(before.photoStacks);
  act(() => cache.store.patchMany(['a'], { rating: 4 }));
  expect(hook.result.current.photoStacksByAsset.get('b')?.cover.rating).toBe(4);
  act(() => cache.beginOperation('first', 'TRASH', ['a']));
  expect(hook.result.current.photoStacksByCover.has('a')).toBe(false);
  expect(hook.result.current.photoStacksByAsset.get('c')?.cover.id).toBe('b');
  act(() => cache.beginOperation('second', 'TRASH', ['b']));
  expect(hook.result.current.photoStacks).toHaveLength(0);
  hook.unmount();
  client.clear();
});

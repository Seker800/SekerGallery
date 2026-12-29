import { useEffect, useMemo, useState } from 'react';
import type { EaglePhotoStack } from '../../lib/eagle-api';
import type { NormalizedEagleAssetPage } from '../eagle/eagle-asset-entity-store';
import type { getEagleWorkspaceCache } from '../eagle/eagle-workspace-cache';
import type { useLibraryGridAssets } from '../eagle/useLibraryGridAssets';

export function usePhotoStackPreference() {
  const [expandPhotoStacks, setExpandPhotoStacks] = useState(() => {
    try {
      return window.localStorage.getItem('seker-eagle.expand-photo-stacks') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem('seker-eagle.expand-photo-stacks', expandPhotoStacks ? '1' : '0');
    } catch {
      // Preferences are best effort.
    }
  }, [expandPhotoStacks]);
  return [expandPhotoStacks, setExpandPhotoStacks] as const;
}

export function usePhotoStackGrid(
  workspaceCache: ReturnType<typeof getEagleWorkspaceCache>,
  pages: readonly NormalizedEagleAssetPage[] | undefined,
  { visibilityRevision, assetStoreRevision }: ReturnType<typeof useLibraryGridAssets>,
) {
  const assetStore = workspaceCache.store;
  const photoStacks = useMemo(() => {
    const stacks = new Map<string, EaglePhotoStack>();
    for (const page of pages ?? [])
      for (const stack of page.photoStacks ?? []) stacks.set(stack.id, stack);
    return [...stacks.values()].flatMap((stack) => {
      const assetIds = stack.assetIds.filter((id) => workspaceCache.operations.visible(id, false));
      if (assetIds.length < 2) return [];
      const cover = workspaceCache.operations.visible(stack.cover.id, false)
        ? stack.cover
        : assetStore.getMany(assetIds)[0];
      return cover ? [{ ...stack, assetIds, cover }] : [];
    });
  }, [pages, workspaceCache, assetStore, visibilityRevision, assetStoreRevision]);
  const photoStacksByCover = useMemo(
    () => new Map(photoStacks.map((stack) => [stack.cover.id, stack])),
    [photoStacks],
  );
  const photoStacksByAsset = useMemo(() => {
    const map = new Map<string, (typeof photoStacks)[number]>();
    for (const stack of photoStacks) for (const id of stack.assetIds) map.set(id, stack);
    return map;
  }, [photoStacks]);
  return { photoStacks, photoStacksByCover, photoStacksByAsset };
}

import { useMemo, useSyncExternalStore } from 'react';
import type { EagleAssetListItem } from '../../lib/eagle-api';
import type { NormalizedEagleAssetPage } from './eagle-asset-entity-store';
import type { EagleLibraryView, getEagleWorkspaceCache } from './eagle-workspace-cache';

/** Preserve raw pagination order while deduplicating overlapping pages. */
export function useLibraryGridAssets(
  workspaceCache: ReturnType<typeof getEagleWorkspaceCache>,
  pages: readonly NormalizedEagleAssetPage[] | undefined,
  libraryView: EagleLibraryView,
) {
  const assetStore = workspaceCache.store;
  const operationRevision = useSyncExternalStore(
    workspaceCache.operations.subscribe,
    workspaceCache.operations.getSnapshot,
    workspaceCache.operations.getSnapshot,
  );
  const assetStoreRevision = useSyncExternalStore(
    assetStore.subscribe,
    assetStore.getSnapshot,
    assetStore.getSnapshot,
  );
  const visibilityRevision = workspaceCache.operations.visibilityRevision;
  const { loadedAssets, loadedAssetsById } = useMemo(() => {
    const uniqueAssets = new Map<string, EagleAssetListItem>();
    for (const page of pages ?? []) {
      for (const id of page.assetIds) {
        if (uniqueAssets.has(id) || !workspaceCache.operations.visible(id, libraryView === 'TRASH'))
          continue;
        const asset = assetStore.get(id);
        if (asset) uniqueAssets.set(id, asset);
      }
    }
    return { loadedAssets: [...uniqueAssets.values()], loadedAssetsById: uniqueAssets };
  }, [assetStore, assetStoreRevision, pages, workspaceCache, visibilityRevision, libraryView]);
  return {
    loadedAssets,
    loadedAssetsById,
    operationRevision,
    visibilityRevision,
    assetStoreRevision,
  };
}

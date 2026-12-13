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
  const loadedAssets = useMemo(() => {
    const uniqueAssets = new Map<string, EagleAssetListItem>();
    pages?.forEach((page) => {
      assetStore.getMany(page.assetIds).forEach((item) => {
        if (workspaceCache.operations.visible(item.id, libraryView === 'TRASH'))
          uniqueAssets.set(item.id, item);
      });
    });
    return [...uniqueAssets.values()];
  }, [assetStore, assetStoreRevision, pages, workspaceCache, operationRevision, libraryView]);
  return { loadedAssets, operationRevision, assetStoreRevision };
}

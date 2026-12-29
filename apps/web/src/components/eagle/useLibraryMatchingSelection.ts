import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../i18n';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import type { EagleAssetFilters, EagleAssetListItem, EagleAssetVersion } from '../../lib/eagle-api';
import type { EagleLibraryView } from './eagle-workspace-cache';
import type { EagleQuickFilterState } from './eagle-quick-filter-state';
import type { useEagleSelectionController } from './useEagleSelectionController';

interface MatchingSelectionOptions {
  selection: Pick<ReturnType<typeof useEagleSelectionController>, 'selectedAssetIds' | 'selectAll'>;
  assetFilters: EagleAssetFilters;
  libraryView: EagleLibraryView;
  quickFilters: EagleQuickFilterState;
  scope?: string;
  assetsById: ReadonlyMap<string, EagleAssetListItem>;
  selectedAsset: (Pick<EagleAssetVersion, 'rowVersion'> & { id: string }) | null;
}

/** A selection can span unloaded pages. Publish it only when every page has arrived. */
export function useLibraryMatchingSelection({
  selection: { selectedAssetIds, selectAll: selectAllAssets },
  assetFilters,
  libraryView,
  quickFilters,
  scope,
  assetsById,
  selectedAsset,
}: MatchingSelectionOptions) {
  const {
    api: { resolveEagleAssetSelection },
  } = useLibraryWorkspace();
  const [selectionVersions, setSelectionVersions] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  const [resolvingSelection, setResolvingSelection] = useState<{ count: number } | null>(null);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const resolveSelectionAbort = useRef<AbortController | null>(null);
  // A new explicit selection, navigation or privacy change supersedes the in-flight intent.
  useEffect(() => {
    setSelectionError(null);
    setResolvingSelection(null);
    return () => {
      resolveSelectionAbort.current?.abort();
      resolveSelectionAbort.current = null;
    };
  }, [
    assetFilters.smartFolderId,
    assetFilters.search,
    libraryView,
    quickFilters,
    scope,
    selectedAssetIds,
  ]);
  useEffect(() => {
    setSelectionVersions((current) => {
      if (!current.size) return current;
      const next = new Map<string, number>();
      for (const id of selectedAssetIds) {
        const version = current.get(id);
        if (version !== undefined) next.set(id, version);
      }
      return next.size === current.size ? current : next;
    });
  }, [selectedAssetIds]);
  const resolveAllMatching = async () => {
    if (resolveSelectionAbort.current) {
      resolveSelectionAbort.current.abort();
      resolveSelectionAbort.current = null;
      setResolvingSelection(null);
      return;
    }
    const controller = new AbortController();
    resolveSelectionAbort.current = controller;
    setResolvingSelection({ count: 0 });
    setSelectionError(null);
    const versions = new Map<string, number>();
    try {
      let cursor: string | undefined;
      do {
        const page = await resolveEagleAssetSelection(
          { ...assetFilters, cursor, limit: undefined },
          { trash: libraryView === 'TRASH', signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        for (const item of page.items) versions.set(item.assetId, item.rowVersion);
        setResolvingSelection({ count: versions.size });
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      setSelectionVersions(versions);
      selectAllAssets([...versions.keys()], assetsById);
    } catch (error) {
      if (!controller.signal.aborted)
        setSelectionError(
          error instanceof Error ? error.message : t('选择全部匹配项失败，请重试。'),
        );
    } finally {
      if (resolveSelectionAbort.current === controller) {
        resolveSelectionAbort.current = null;
        setResolvingSelection(null);
      }
    }
  };
  const selectedAssetVersions = useMemo(() => {
    const versions: EagleAssetVersion[] = [];
    for (const assetId of selectedAssetIds) {
      const rowVersion = Math.max(
        selectionVersions.get(assetId) ?? -1,
        assetsById.get(assetId)?.rowVersion ?? -1,
        assetId === selectedAsset?.id ? selectedAsset.rowVersion : -1,
      );
      if (rowVersion >= 0) versions.push({ assetId, rowVersion });
    }
    return versions;
  }, [selectedAssetIds, assetsById, selectedAsset, selectionVersions]);
  return {
    resolveAllMatching,
    resolvingSelection,
    selectionError,
    dismissSelectionError: () => setSelectionError(null),
    selectedAssetVersions,
  };
}

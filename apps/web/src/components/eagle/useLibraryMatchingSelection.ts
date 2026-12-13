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
  assetsById: ReadonlyMap<string, EagleAssetListItem>;
  selectedAsset: (Pick<EagleAssetVersion, 'rowVersion'> & { id: string }) | null;
}

/** A selection can span unloaded pages. Publish it only when every page has arrived. */
export function useLibraryMatchingSelection({
  selection: { selectedAssetIds, selectAll: selectAllAssets },
  assetFilters,
  libraryView,
  quickFilters,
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
  useEffect(() => () => resolveSelectionAbort.current?.abort(), []);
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
  useEffect(() => {
    resolveSelectionAbort.current?.abort();
  }, [assetFilters.smartFolderId, assetFilters.search, libraryView, quickFilters]);
  const resolveAllMatching = async () => {
    if (resolvingSelection) {
      resolveSelectionAbort.current?.abort();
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
      selectAllAssets([...versions.keys()]);
    } catch (error) {
      if (!controller.signal.aborted)
        setSelectionError(
          error instanceof Error ? error.message : t('选择全部匹配项失败，请重试。'),
        );
    } finally {
      if (resolveSelectionAbort.current === controller) resolveSelectionAbort.current = null;
      setResolvingSelection(null);
    }
  };
  const selectedAssetVersions: EagleAssetVersion[] = useMemo(
    () =>
      selectedAssetIds.flatMap((assetId) => {
        const listVersion = assetsById.get(assetId)?.rowVersion;
        const detailVersion = assetId === selectedAsset?.id ? selectedAsset.rowVersion : undefined;
        const versions = [selectionVersions.get(assetId), listVersion, detailVersion].filter(
          (version): version is number => version !== undefined,
        );
        return versions.length ? [{ assetId, rowVersion: Math.max(...versions) }] : [];
      }),
    [selectedAssetIds, assetsById, selectedAsset, selectionVersions],
  );
  return {
    resolveAllMatching,
    resolvingSelection,
    selectionError,
    dismissSelectionError: () => setSelectionError(null),
    selectedAssetVersions,
  };
}

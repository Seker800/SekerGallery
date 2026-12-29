import { useProgressQueryInterval } from '../../lib/useRefreshPolicy';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import { useEffect, useMemo, useState } from 'react';
import { useQuery, type QueryKey } from '@tanstack/react-query';
import { type EagleAssetListItem } from '../../lib/eagle-api';
import type { EagleAssetEntityStore } from './eagle-asset-entity-store';

export function getEagleProcessingPollInterval(
  visibility: DocumentVisibilityState,
  successfulSyncs: number,
): number | false {
  if (visibility === 'hidden') return false;
  // Session publication often finishes a fraction of a second before the grid image.
  if (successfulSyncs === 0) return 450;
  if (successfulSyncs === 1) return 1_200;
  return successfulSyncs < 3 ? 5_000 : 10_000;
}

/** Folded collections can contain unfinished items outside the rendered cover or loaded page. */
export function getEagleProcessingAssetIds(
  assets: readonly EagleAssetListItem[],
  additional: readonly string[] = [],
) {
  return [
    ...new Set([
      ...assets.filter((item) => item.lifecycleStatus === 'PROCESSING').map((item) => item.id),
      ...additional,
    ]),
  ].slice(0, 100);
}

export function useEagleProcessingUpdates(input: {
  assets: EagleAssetListItem[];
  additionalProcessingAssetIds?: string[];
  enabled: boolean;
  assetStore: EagleAssetEntityStore;
  onRegroup: (singleReady: boolean) => void;
  updatesQueryKey: (assetIds: string[]) => QueryKey;
}) {
  const {
    libraryMode,
    api: { listEagleAssetUpdates },
  } = useLibraryWorkspace();

  const [visibility, setVisibility] = useState<DocumentVisibilityState>(() =>
    typeof document === 'undefined' ? 'visible' : document.visibilityState,
  );
  useEffect(() => {
    const updateVisibility = () => setVisibility(document.visibilityState);
    document.addEventListener('visibilitychange', updateVisibility);
    return () => document.removeEventListener('visibilitychange', updateVisibility);
  }, []);
  const processingAssetIds = useMemo(
    () => getEagleProcessingAssetIds(input.assets, input.additionalProcessingAssetIds),
    [input.assets, input.additionalProcessingAssetIds],
  );
  const interval = useProgressQueryInterval<Awaited<ReturnType<typeof listEagleAssetUpdates>>>(
    (rows) => rows.some((row) => row.lifecycleStatus === 'PROCESSING'),
    (rows) => rows.map((row) => [row.id, row.lifecycleStatus, row.mediaRevision, row.renditions]),
  );
  const updatesQuery = useQuery({
    queryKey: input.updatesQueryKey(processingAssetIds),
    queryFn: ({ signal }) => listEagleAssetUpdates(processingAssetIds, signal),
    enabled: input.enabled && visibility === 'visible' && processingAssetIds.length > 0,
    refetchInterval: (query) => {
      const normal = interval(query);
      if (normal === false || query.state.error) return normal;
      const early = getEagleProcessingPollInterval(
        visibility,
        Math.max(0, query.state.dataUpdateCount - 1),
      );
      return early === false ? false : Math.min(early, normal);
    },
    refetchOnWindowFocus: false,
    retry: false,
    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    const updates = updatesQuery.data;
    if (!updates?.length) return;
    input.assetStore.mergeProcessingUpdates(updates);
    if (
      updates.some(
        (row) =>
          row.lifecycleStatus === 'READY' && (libraryMode === 'PHOTO' || row.livePhotoComponent),
      )
    )
      input.onRegroup(updates.length === 1);
  }, [input.assetStore, input.onRegroup, updatesQuery.data, libraryMode]);
}

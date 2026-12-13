import type { QueryClient } from '@tanstack/react-query';
import { invalidateDesktopAssetsAndRefresh } from '../../lib/desktop-cache';
import { eagleAssetListFilters } from '../../lib/eagle-query-key-shape';
import { isEagleAssetDetailKey, type createEagleQueryKeys } from './eagle-query-keys';
import {
  metadataListMembershipSensitive,
  ratingListMembershipSensitive,
  tagListMembershipSensitive,
} from './eagle-list-dependencies';

type EagleQueryKeys = ReturnType<typeof createEagleQueryKeys>;

const membershipRules = {
  rating: ratingListMembershipSensitive,
  metadata: metadataListMembershipSensitive,
  tags: tagListMembershipSensitive,
};

function affectedLists(keys: EagleQueryKeys, change: keyof typeof membershipRules | 'all') {
  return {
    queryKey: keys.assets,
    predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => {
      const filters = eagleAssetListFilters(queryKey);
      return filters !== null && (change === 'all' || membershipRules[change](filters));
    },
  };
}

export function refreshChangedMembership(
  client: QueryClient,
  keys: EagleQueryKeys,
  change: 'rating' | 'metadata',
) {
  const lists = affectedLists(keys, change);
  // Preserve the no-op path for writes already reflected in the entity store.
  if (client.getQueryCache().find({ ...lists, exact: false })) {
    return client.invalidateQueries(lists);
  }
}

export function refreshAssetDetails(
  client: QueryClient,
  keys: EagleQueryKeys,
  assetIds: readonly string[],
) {
  const affected = new Set(assetIds);
  const [, ownerId, mode] = keys.root;
  return client.invalidateQueries({
    predicate: ({ queryKey }) =>
      isEagleAssetDetailKey(queryKey, ownerId ?? '', mode) && affected.has(String(queryKey[4])),
  });
}

/** Tag writes refresh tag-sensitive membership and counts, not every cached list. */
export function refreshEagleAssetRelations(
  client: QueryClient,
  keys: EagleQueryKeys,
  assetIds: readonly string[],
  options: { refreshLists?: boolean } = {},
) {
  return invalidateDesktopAssetsAndRefresh(assetIds, () =>
    Promise.all([
      client.invalidateQueries({ queryKey: keys.manualTags }),
      client.invalidateQueries({ queryKey: keys.manualTagGroups }),
      client.invalidateQueries({ queryKey: keys.smartFolders }),
      client.invalidateQueries({ queryKey: keys.vectorSummary }),
      client.invalidateQueries(affectedLists(keys, options.refreshLists ? 'all' : 'tags')),
      refreshAssetDetails(client, keys, assetIds),
    ]),
  );
}

/** A newly published copy invalidates only mounted lists plus the facts that changed globally. */
export function refreshAfterNewAsset(client: QueryClient, keys: EagleQueryKeys) {
  return Promise.all([
    // Mark every cached list stale without refetching unmounted ones; mounted lists
    // are refetched below so the new asset appears in the current view.
    client.invalidateQueries({ queryKey: keys.assets, refetchType: 'none' }),
    ...client
      .getQueryCache()
      .findAll({ queryKey: keys.assets, type: 'active' })
      .map((query) => client.invalidateQueries({ queryKey: query.queryKey, exact: true })),
    client.invalidateQueries({ queryKey: keys.manualTags }),
    client.invalidateQueries({ queryKey: keys.smartFolders }),
    client.invalidateQueries({ queryKey: keys.libraryCounts }),
  ]);
}

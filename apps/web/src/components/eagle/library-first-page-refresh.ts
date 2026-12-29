import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { LibraryMode } from '@sekereagle/library-core';
import type { NormalizedEagleAssetPage } from './eagle-asset-entity-store';
import { isEagleAssetListKey } from './eagle-query-keys';
type AssetListView = 'ACTIVE' | 'PRIVATE' | 'TRASH';

/** Fetch the visible head without replacing loaded cursors. The epoch fences
 * a response against revocation and session changes while IO is in flight. */
export async function refreshLibraryFirstPages(
  client: QueryClient,
  ownerId: string,
  getEpoch: () => number,
  mode: LibraryMode,
  views: readonly AssetListView[],
) {
  const queries = client.getQueryCache().findAll({
    predicate: (query) =>
      query.isActive() &&
      views.some((view) => isEagleAssetListKey(query.queryKey, ownerId, mode, view)),
  });
  const failed = new Set<AssetListView>();
  for (const query of queries) {
    const data = query.state.data as InfiniteData<NormalizedEagleAssetPage, string> | undefined;
    const fn = query.options.queryFn;
    if (!data?.pages.length || typeof fn !== 'function') continue;

    const epoch = getEpoch();
    let page: NormalizedEagleAssetPage;
    try {
      page = await client.fetchQuery<NormalizedEagleAssetPage>({
        queryKey: [...query.queryKey, 'operation-first-page'],
        gcTime: 0,
        staleTime: 0,
        retry: 2,
        queryFn: async ({ signal }) =>
          (await fn({
            client: client,
            queryKey: query.queryKey,
            signal,
            pageParam: data.pageParams[0],
            direction: 'forward',
            meta: query.meta,
          })) as NormalizedEagleAssetPage,
      });
    } catch {
      for (const view of views)
        if (isEagleAssetListKey(query.queryKey, ownerId, mode, view)) failed.add(view);
      continue;
    }
    if (getEpoch() !== epoch || client.getQueryCache().get(query.queryHash) !== query) continue;
    client.setQueryData<InfiniteData<NormalizedEagleAssetPage, string>>(
      query.queryKey,
      (current) => {
        if (!current?.pages.length) return current;
        const first = current.pages[0];
        const ids = new Set(page.assetIds);
        return {
          ...current,
          pages: [
            {
              ...first,
              assetIds: [...page.assetIds, ...first.assetIds.filter((id) => !ids.has(id))],
              photoStacks: [
                ...new Map(
                  [...(first.photoStacks ?? []), ...(page.photoStacks ?? [])].map((stack) => [
                    stack.id,
                    stack,
                  ]),
                ).values(),
              ],
            },
            ...current.pages.slice(1),
          ],
        };
      },
    );
  }
  return failed;
}

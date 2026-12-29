import { refreshLibraryFirstPages } from './library-first-page-refresh';
import type { LibraryMode } from '@sekereagle/library-core';
import { assetMetadataChange } from './eagle-list-dependencies';
import type { AssetOperationKind, AssetOperationSummary } from '@sekereagle/library-core';
import { EagleOperationChanges } from './eagle-operation-changes';
import { LibraryUploadQueue } from '../../lib/library-upload-queue';
import { OriginalDownloadQueue } from '../../lib/original-download-queue';
import type { EagleQuickFilterState } from './eagle-quick-filter-state';
import { QueryObserver, type QueryClient } from '@tanstack/react-query';
import { ThumbnailLoadService } from '../media/loading/thumbnailLoadService';
import { EagleAssetEntityStore } from './eagle-asset-entity-store';
import { createEagleQueryKeys, eagleQuerySection, isEagleAssetListShape } from './eagle-query-keys';

export type EagleLibraryView =
  | 'ACTIVE'
  | 'PRIVATE'
  | 'TRASH'
  | 'MANUAL_TAGS'
  | 'VECTOR_REVIEW'
  | 'VECTOR_TAGS'
  | 'VECTOR_UNCLASSIFIED'
  | 'PROCESSING'
  | 'ACCOUNT';
export type EaglePhotoView = 'timeline' | 'map' | 'people' | 'agent' | 'statistics';

// Normalized page IDs and their entities must have the same lifetime. Keep only
// workspaces that still have a list in React Query; its existing GC bounds idle use.
const caches = new WeakMap<QueryClient, Map<string, EagleWorkspaceCache>>();

export function getEagleWorkspaceCache(client: QueryClient, ownerId: string, mode: LibraryMode) {
  let scopes = caches.get(client);
  if (!scopes) {
    scopes = new Map();
    caches.set(client, scopes);
  }
  const scope = JSON.stringify([ownerId, mode]);
  let cache = scopes.get(scope);
  if (!cache) {
    cache = new EagleWorkspaceCache(client, ownerId, mode, () => scopes.delete(scope));
    scopes.set(scope, cache);
  }
  return cache;
}

class EagleWorkspaceCache {
  readonly operations = new EagleOperationChanges();
  beginOperation(
    id: string,
    kind: AssetOperationKind,
    assetIds: string[],
    projectedCount?: number,
    targetMode?: LibraryMode,
  ) {
    const existing = this.operations.get(id);
    if (existing?.pending) return;
    const affectsCount = kind === 'TRASH' || kind === 'RESTORE' || kind === 'DUPLICATE_CLEANUP';
    if (affectsCount) {
      const countQuery = this.client
        .getQueryCache()
        .findAll({ queryKey: this.#keys.libraryCounts })[0];
      const count = (countQuery?.state.data as { count?: number } | undefined)?.count;
      const knownCount =
        projectedCount ??
        [...new Set(assetIds)].filter(
          (assetId) =>
            this.store.get(assetId) && this.operations.visible(assetId, kind === 'RESTORE'),
        ).length;
      this.operations.adjustCount(count, knownCount * (kind === 'RESTORE' ? 1 : -1));
    }
    if (existing) this.operations.resume(id);
    else this.operations.begin(id, kind, assetIds, projectedCount, targetMode);
    if (affectsCount) {
      const companions = assetIds.flatMap((assetId) => {
        const motion = this.store.get(assetId)?.livePhotoMotion;
        return motion ? [motion.assetId] : [];
      });
      if (companions.length) this.operations.expand(id, companions);
    }
  }
  browse: {
    search: string;
    quickFilters: EagleQuickFilterState;
    activeSmartFolderId: string | null;
    smartFolderOrder: 'DATE' | 'RELEVANCE';
    libraryView: EagleLibraryView;
    photoView: EaglePhotoView;
    filtersExpanded: boolean;
    selectedAssetIds: string[];
    selectedAssetId: string | null;
    isInspectorVisible: boolean;
    isBatchSelection: boolean;
    selectionMode: boolean;
  } | null = null;
  readonly uploads: LibraryUploadQueue;
  readonly downloads = new OriginalDownloadQueue(() => this.retainTransfer());
  private retainTransfer() {
    const release = this.retain(false);
    const query = this.client.getQueryCache().findAll({ queryKey: this.#keys.root })[0];
    // Observe without fetching: normal GC must not revoke an ongoing save. An
    // explicit session/privacy removal still removes the query and aborts it.
    const observer = query
      ? new QueryObserver(this.client, {
          ...query.options,
          queryKey: query.queryKey,
          enabled: false,
        })
      : undefined;
    const unsubscribe = observer?.subscribe(() => undefined);
    return () => {
      unsubscribe?.();
      release();
    };
  }
  readonly scrollPositions = new Map<string, number>();
  #statusCheck: ReturnType<typeof setTimeout> | undefined;
  #statusDeadline = 0;
  // The admission response already describes queued work. Give the worker
  // a chance to publish receipts before reading again, including on undo.
  observeAccepted(summary: AssetOperationSummary) {
    if (this.#disposed) return;
    this.operations.observe(summary);
    const { kind, queued, running } = summary;
    const shortAction =
      kind === 'TRASH' ||
      kind === 'RESTORE' ||
      kind === 'SEND' ||
      (kind === 'METADATA_COMMAND' &&
        (assetMetadataChange(summary.commandType) || summary.commandType === 'PHOTO_GROUP_UPDATE'));
    if (!shortAction || !(queued || running) || !this.operations.get(summary.id)?.pending) {
      void this.client.invalidateQueries({ queryKey: this.#keys.operations });
      return;
    }
    // A late undo in the same burst needs its own settling time. Bound the
    // debounce so continuous editing cannot postpone observation indefinitely.
    const now = Date.now();
    const first = this.#statusCheck === undefined;
    if (first) this.#statusDeadline = now + 800;
    // The viewer waits for a receipt to reflect favorites, tags and covers.
    // Multi-item tags and bursts still share the normal settling window.
    const singleTagChange =
      summary.total === 1 && assetMetadataChange(summary.commandType) === 'tags';
    const delay =
      first && (summary.commandType === 'PHOTO_GROUP_UPDATE' || singleTagChange) ? 150 : 400;
    clearTimeout(this.#statusCheck);
    this.#statusCheck = setTimeout(
      () => {
        this.#statusCheck = undefined;
        if (this.operations.hasPending())
          void this.client.invalidateQueries({ queryKey: this.#keys.operations });
      },
      Math.min(delay, Math.max(0, this.#statusDeadline - now)),
    );
  }
  #lastRegroup = -Infinity;
  #regroupTimer?: ReturnType<typeof setTimeout>;
  // Thumbnails are merged immediately. Folded photos and capture order need
  // a consistent list read, shared by the burst and cancelled on revocation.
  scheduleRegroup = (singleReady = false) => {
    if (this.#disposed || this.#regroupTimer !== undefined) return;
    const refresh = () => {
      this.#regroupTimer = undefined;
      this.#lastRegroup = Date.now();
      void this.client.invalidateQueries({ queryKey: this.#keys.assets });
    };
    if (singleReady && Date.now() - this.#lastRegroup >= 1000) refresh();
    else this.#regroupTimer = setTimeout(refresh, 1000);
  };
  #clearOperations() {
    this.#lastRegroup = -Infinity;
    clearTimeout(this.#regroupTimer);
    this.#regroupTimer = undefined;
    clearTimeout(this.#statusCheck);
    this.#statusCheck = undefined;
    this.operations.clear();
  }
  clearNavigation() {
    this.#clearOperations();
    this.downloads.clear();
    this.uploads.clear();
    this.browse = null;
    this.scrollPositions.clear();
  }
  readonly store;
  readonly thumbnails = new ThumbnailLoadService({
    maxEntries: 2_048,
    maxBytes: 128 * 1024 * 1024,
  });
  readonly #keys;
  readonly #unsubscribe;
  #references = 0;
  #disposed = false;
  #entityReferences = new Map<string, Set<string>>();
  #entityCollection: ReturnType<typeof setTimeout> | undefined;
  // Wait until query promises have published their normalized pages. In particular,
  // never collect a just-normalized response inside a query observer notification.
  #scheduleEntityCollection() {
    if (this.#entityCollection !== undefined || this.#disposed) return;
    this.#entityCollection = setTimeout(() => {
      this.#entityCollection = undefined;
      if (this.#disposed) return;
      const ids = new Set<string>();
      for (const references of this.#entityReferences.values())
        for (const id of references) ids.add(id);
      this.store.retainOnly(ids);
    }, 0);
  }

  constructor(
    private readonly client: QueryClient,
    ownerId: string,
    mode: LibraryMode,
    private readonly onDispose: () => void,
  ) {
    this.#keys = createEagleQueryKeys(ownerId, mode);
    this.uploads = new LibraryUploadQueue(
      (key) => this.client.invalidateQueries({ queryKey: key }),
      () => this.retainTransfer(),
      () =>
        refreshLibraryFirstPages(client, ownerId, () => this.operations.epoch, mode, ['ACTIVE']),
    );
    // Query clients (including connection/session resets) must not share entities.
    this.store = new EagleAssetEntityStore();
    this.#unsubscribe = client.getQueryCache().subscribe((event) => {
      const key: unknown = event.query.queryKey;
      if (!Array.isArray(key)) return;
      if (!this.#keys.root.every((part, index) => key[index] === part)) return;
      if (event.type === 'updated' && event.action.type === 'success') {
        const ids = queryAssetReferences(key, event.query.state.data);
        if (ids) {
          this.#entityReferences.set(event.query.queryHash, ids);
          this.#scheduleEntityCollection();
        } else if (this.#entityReferences.delete(event.query.queryHash))
          this.#scheduleEntityCollection();
      }
      if (event.type === 'removed') {
        this.#entityReferences.delete(event.query.queryHash);
        this.#scheduleEntityCollection();
        if (!client.getQueryCache().findAll({ queryKey: this.#keys.root }).length) {
          this.downloads.clear();
          this.uploads.clear();
          this.#clearOperations();
        }
        this.#collect();
      }
    });
  }

  retain(privateVisible: boolean) {
    this.#references += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      // An unlocked workspace is never retained across navigation. This also
      // removes private catalogs/details, rather than merely hiding their cards.
      if (privateVisible) {
        this.client.removeQueries({ queryKey: this.#keys.root });
        this.clearNavigation();
        this.store.clear();
        this.thumbnails.dispose();
      }
      this.#references -= 1;
      // React can replay effect cleanup/setup in one turn. Purge private data
      // immediately, but defer destroying the resource owner until setup finishes.
      queueMicrotask(() => this.#collect());
    };
  }

  #collect() {
    if (this.#disposed || this.#references || this.operations.hasPending()) return;
    const lists = this.client.getQueryCache().findAll({ queryKey: this.#keys.assets });
    if (lists.some(({ queryKey }) => queryKey.length === this.#keys.assets.length + 2)) return;
    if (
      this.client
        .getQueryCache()
        .findAll({ queryKey: this.#keys.assetDetails })
        .some((query) => query.state.data !== undefined)
    )
      return;
    this.#disposed = true;
    this.clearNavigation();
    this.uploads.dispose();
    clearTimeout(this.#entityCollection);
    this.#entityReferences.clear();
    this.#unsubscribe();
    this.store.clear();
    this.thumbnails.dispose();
    this.onDispose();
  }
}

function queryAssetReferences(key: readonly unknown[], data: unknown): Set<string> | null {
  if (!data || typeof data !== 'object') return null;
  if (eagleQuerySection(key) === 'asset-detail' && 'id' in data && typeof data.id === 'string')
    return new Set([data.id]);
  if (!isEagleAssetListShape(key) || !('pages' in data) || !Array.isArray(data.pages)) return null;
  const ids = new Set<string>();
  for (const page of data.pages as unknown[]) {
    if (!page || typeof page !== 'object') continue;
    if ('assetIds' in page && Array.isArray(page.assetIds))
      for (const id of page.assetIds as unknown[]) if (typeof id === 'string') ids.add(id);
    if ('photoStacks' in page && Array.isArray(page.photoStacks))
      for (const stack of page.photoStacks as unknown[]) {
        if (
          stack &&
          typeof stack === 'object' &&
          'cover' in stack &&
          stack.cover &&
          typeof stack.cover === 'object' &&
          'id' in stack.cover &&
          typeof stack.cover.id === 'string'
        )
          ids.add(stack.cover.id);
      }
  }
  return ids;
}

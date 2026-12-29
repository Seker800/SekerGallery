import { LIBRARY_MODES, type LibraryMode } from '@sekereagle/library-core';
import { usePageVisible } from '../../lib/useRefreshPolicy';
import { createEagleQueryKeys } from './eagle-query-keys';
import { getEagleWorkspaceCache } from './eagle-workspace-cache';
import { ApiError } from '../../lib/api-error';
import { useEffect, useMemo, useRef } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import type { AssetOperationKind, AssetOperationSummary } from '@sekereagle/library-core';
import { createAssetOperationsApi } from '../../lib/asset-operations-api';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import { getAssetOperationRefresher } from './asset-operation-refresh';
import { createOperationPollSchedule } from './asset-operation-polling';

export function useEnqueueAssetOperation(rejectionFeedback: 'notice' | 'inline' = 'notice') {
  const { ownerId, libraryMode } = useLibraryWorkspace();
  const client = useQueryClient();
  const api = useMemo(() => createAssetOperationsApi(libraryMode), [libraryMode]);
  const pendingIds = useRef(new Map<string, string>());
  return async (kind: AssetOperationKind, assetIds: string[] = [], targetMode?: LibraryMode) => {
    const key = JSON.stringify([ownerId, libraryMode, kind, targetMode, [...assetIds].sort()]);
    const operationId = pendingIds.current.get(key) ?? crypto.randomUUID();
    pendingIds.current.set(key, operationId);
    const cache = getEagleWorkspaceCache(client, ownerId, libraryMode);
    const changes = cache.operations;
    cache.beginOperation(operationId, kind, assetIds, undefined, targetMode);
    try {
      const operation = await api.enqueue({
        operationId,
        kind,
        assetIds,
        ...(targetMode ? { targetMode } : {}),
      });
      pendingIds.current.delete(key);
      cache.observeAccepted(operation);
      return operation;
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408
      ) {
        changes.reject(operationId, error.message, rejectionFeedback);
        // A rejected transfer never changed membership or optimistic counts.
        // The confirmation dialog already owns the actionable error.
        if (kind !== 'SEND') {
          await client.invalidateQueries({
            queryKey: createEagleQueryKeys(ownerId, libraryMode).libraryCounts,
          });
          changes.confirmCounts();
        }
      } else changes.uncertain(operationId, error instanceof Error ? error.message : String(error));
      throw error;
    }
  };
}
export function useAssetOperationList(
  includePrivate: boolean,
  enabled = true,
  observe = false,
  scope: LibraryMode | 'ALL' = 'ALL',
) {
  const client = useQueryClient();
  const visibleWindow = usePageVisible();
  const { ownerId, libraryMode } = useLibraryWorkspace();
  const schedules = useMemo(
    () => LIBRARY_MODES.map(() => createOperationPollSchedule()),
    [ownerId, includePrivate, libraryMode],
  );
  const apis = useMemo(() => LIBRARY_MODES.map(createAssetOperationsApi), []);
  return useQueries({
    queries: LIBRARY_MODES.map((mode, index) => {
      const visible = includePrivate && mode === libraryMode;
      return {
        queryKey: createEagleQueryKeys(ownerId, mode).operationList(visible),
        queryFn: ({ signal }: { signal: AbortSignal }) => apis[index].list(visible, signal),
        enabled: enabled && visibleWindow && (scope === 'ALL' || scope === mode),
        // The workspace already owns progress observation. Opening a second
        // view should not repeat a fresh four-library read.
        refetchOnMount: observe
          ? true
          : (query: { state: { isInvalidated: boolean; dataUpdatedAt: number } }) =>
              query.state.isInvalidated || Date.now() - query.state.dataUpdatedAt >= 15_000,
        refetchOnWindowFocus: false,
        staleTime: 1000,
        retry: false,
        refetchInterval: (query: {
          state: {
            data?: AssetOperationSummary[];
            dataUpdatedAt: number;
            error: unknown;
            errorUpdateCount: number;
          };
        }) =>
          !observe ||
          !visibleWindow ||
          (query.state.error instanceof ApiError &&
            (query.state.error.status === 401 || query.state.error.status === 403))
            ? false
            : schedules[index](
                query.state.data,
                getEagleWorkspaceCache(client, ownerId, mode).operations.hasPending(),
                query.state.error ? query.state.errorUpdateCount : 0,
                // Renders during a read must not push the next poll back.
                query.state.dataUpdatedAt || Date.now(),
              ),
        refetchIntervalInBackground: false,
      };
    }),
  });
}
/** Observe durable outcomes across libraries even while a modal is closed. */
export function useAssetOperationProgress(includePrivate: boolean, enabled: boolean) {
  const { ownerId } = useLibraryWorkspace();
  const client = useQueryClient();
  const queries = useAssetOperationList(includePrivate, enabled, true);
  const previous = useRef(
    new Map<LibraryMode, { rows?: AssetOperationSummary[]; updatedAt: number }>(),
  );
  useEffect(() => {
    queries.forEach(({ data: rows, dataUpdatedAt: updatedAt }, index) => {
      const mode = LIBRARY_MODES[index];
      const snapshot = previous.current.get(mode);
      if (snapshot?.rows === rows && snapshot?.updatedAt === updatedAt) return;
      previous.current.set(mode, { rows, updatedAt });
      const changes = getEagleWorkspaceCache(client, ownerId, mode).operations;
      const currentIds = new Set(rows?.map((row) => row.id));
      const prior = new Map(snapshot?.rows?.map((row) => [row.id, row]));
      for (const tracked of changes.entries) {
        if (tracked.pending && !currentIds.has(tracked.id))
          void getAssetOperationRefresher(client, ownerId).reconcile(mode, {
            id: tracked.id,
            kind: tracked.kind,
            libraryMode: mode,
            total: tracked.assetIds.length,
            completed: 0,
            running: 0,
            queued: 0,
            failed: 0,
            cancelled: 0,
            state: 'STOPPED',
            errors: [],
          });
      }
      for (const row of rows ?? []) {
        if (row.undoOf && changes.get(row.undoOf)) {
          changes.setUndo(row.undoOf, row.id);
          if (!changes.get(row.id))
            getEagleWorkspaceCache(client, ownerId, mode).beginOperation(row.id, 'RESTORE', []);
        }
        const tracked = changes.get(row.id);
        const old = prior.get(row.id);
        if (tracked) changes.observe(row);
        if (
          !row.running &&
          !row.queued &&
          (tracked?.pending ||
            (snapshot?.rows !== undefined && JSON.stringify(old) !== JSON.stringify(row)))
        ) {
          void getAssetOperationRefresher(client, ownerId).reconcile(mode, row);
        }
      }
    });
  }, [client, ownerId, queries]);
}

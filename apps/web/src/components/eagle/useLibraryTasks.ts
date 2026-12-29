import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import {
  LIBRARY_MODES,
  resolveTaskPresentation,
  taskExecutionPriority,
  taskOverviewModelIssue,
  type LibraryMode,
  type TaskCenterOverview,
} from '@sekereagle/library-core';
import { createEagleTaskCenterApi } from '../../lib/eagle-task-center-api';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import { useScopedProgressQueryInterval } from '../../lib/useRefreshPolicy';
import { createEagleQueryKeys } from './eagle-query-keys';
import { useAssetOperationList } from './useAssetOperations';
import type { TaskQueueItem } from './TaskQueueBrowser';

export type LibraryTaskScope = LibraryMode | 'ALL';

function nextTaskWake(value: TaskCenterOverview) {
  const times = value.groups
    .flatMap((group) =>
      group.waiting.flatMap((wait) => (wait.count && wait.nextAt ? [Date.parse(wait.nextAt)] : [])),
    )
    .filter(Number.isFinite);
  return times.length ? new Date(Math.min(...times)) : null;
}

const needsObservation = (value: TaskCenterOverview) =>
  value.groups.some((group) => {
    const status = resolveTaskPresentation(group, value.settings, value.embedding).status;
    return group.running > 0 || status === 'RUNNING' || status === 'QUEUED';
  });
const progress = (value: TaskCenterOverview) =>
  value.groups.map((group) => [
    group.id,
    group.running,
    group.queued,
    group.completed,
    group.failed,
    group.approval,
    group.presentation?.status,
  ]);

export function taskLane({ group, schedule, embedding }: TaskQueueItem) {
  const { status, reason } = resolveTaskPresentation(group, schedule, embedding);
  if (status === 'RUNNING' || status === 'QUEUED') return 'active';
  if (
    status === 'WAITING' &&
    (reason === 'SCHEDULE' ||
      reason === 'RETRY' ||
      reason === 'DEPENDENCY' ||
      reason === 'MODEL_BUSY')
  )
    return 'waiting';
  return 'other';
}

export function needsAttention({ group, schedule, embedding }: TaskQueueItem) {
  if (group.failed || group.approval) return true;
  if (!group.queued && !group.running) return false;
  const { reason } = resolveTaskPresentation(group, schedule, embedding);
  return (
    group.availability === 'DISABLED' ||
    [reason, ...group.waiting.filter((w) => w.count).map((w) => w.reason)].some(
      (r) =>
        r === 'DISABLED' ||
        r === 'MODEL_OFFLINE' ||
        r === 'MODEL_DRIFTED' ||
        r === 'WORKER_OFFLINE' ||
        r === 'DEPENDENCY_FAILED',
    )
  );
}

export function useLibraryTaskOperations(includePrivate: boolean, scope: LibraryTaskScope) {
  const queries = useAssetOperationList(includePrivate, true, false, scope).filter(
    (_, i) => scope === 'ALL' || scope === LIBRARY_MODES[i],
  );
  const operations = queries
    .flatMap((q) => q.data ?? [])
    .filter((op) => scope === 'ALL' || op.libraryMode === scope);
  return {
    queries,
    operations,
    active: operations.filter((op) => op.running || op.queued),
    failed: operations.filter((op) => op.failed),
    recent: operations.filter((op) => !op.running && !op.queued && !op.failed),
  };
}

export function useLibraryTasks(
  includePrivate: boolean,
  scope: LibraryTaskScope,
  history: boolean,
) {
  const { ownerId, libraryMode, api } = useLibraryWorkspace();
  const modes = scope === 'ALL' ? LIBRARY_MODES : [scope];
  const apis = useMemo(() => LIBRARY_MODES.map(createEagleTaskCenterApi), []);
  const apiFor = (mode: LibraryMode) =>
    mode === libraryMode ? api : apis[LIBRARY_MODES.indexOf(mode)];
  const intervalFor = useScopedProgressQueryInterval(needsObservation, progress, nextTaskWake);
  const queries = useQueries({
    queries: modes.map((mode) => ({
      queryKey: [
        ...createEagleQueryKeys(ownerId, mode).taskCenter,
        includePrivate,
        history ? 'HISTORY' : 'ACTIVE',
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        history
          ? apiFor(mode).fetchEagleTaskHistory(signal)
          : apiFor(mode).fetchEagleTaskCenter(signal),
      refetchInterval: history ? false : intervalFor(mode),
      refetchOnWindowFocus: false,
      staleTime: 2000,
      retry: false,
    })),
  });
  const entries = queries.flatMap((q, i) => (q.data ? [{ mode: modes[i], summary: q.data }] : []));
  const cards = entries
    .flatMap(({ mode, summary }) =>
      summary.groups.map((group) => ({
        group,
        mode,
        schedule: summary.settings,
        embedding: summary.embedding,
      })),
    )
    .sort(
      (a, b) =>
        taskExecutionPriority(b.group.id) - taskExecutionPriority(a.group.id) ||
        a.mode.localeCompare(b.mode),
    );
  const modelStates = entries.map(({ summary }) =>
    summary.modelIssue !== undefined
      ? summary.modelIssue
      : taskOverviewModelIssue(summary.groups, summary.embedding),
  );
  const ops = useLibraryTaskOperations(includePrivate, scope);
  const all = [...queries, ...ops.queries];
  const pending = modes.filter((_, i) => queries[i].isPending || ops.queries[i].isPending);
  const errors = modes.flatMap((mode, i) => {
    const error = queries[i].error ?? ops.queries[i].error;
    return error ? [{ mode, error }] : [];
  });
  return {
    apiFor,
    modes,
    entries,
    cards,
    ops,
    pending,
    errors,
    modelIssue: modelStates.includes('DRIFTED')
      ? 'DRIFTED'
      : modelStates.includes('OFFLINE')
        ? 'OFFLINE'
        : null,
    fetching: all.some((q) => q.isFetching),
    refresh: (failedOnly = false) =>
      Promise.all(
        all.filter((q) => !failedOnly || q.error).map((q) => q.refetch({ cancelRefetch: false })),
      ),
  };
}

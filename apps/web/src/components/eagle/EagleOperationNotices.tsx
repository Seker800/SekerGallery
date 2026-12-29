import { operationKindPresentation, noticeTitles } from './asset-operation-kind';
import { createEagleQueryKeys } from './eagle-query-keys';
import { useAssetOperationActions } from './useAssetOperationActions';
import { useLibraryNoticeTimer } from '../library/useLibraryNoticeTimer';
import { type ReactNode, useMemo, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import { createDuplicatesApi } from '../../lib/eagle-duplicates-api';
import { createAssetOperationsApi } from '../../lib/asset-operations-api';
import { getEagleWorkspaceCache } from './eagle-workspace-cache';
import { useEnqueueAssetOperation } from './useAssetOperations';
import { t } from '../../i18n';
import styles from './EagleOperationNotices.module.css';

function failedRequestIds(requestIds: string[], failedIds: string[]) {
  const failed = new Set(failedIds);
  return requestIds.filter((id) => failed.has(id));
}

export function EagleOperationNotices({ onShowProgress }: { onShowProgress?: () => void }) {
  const { ownerId, libraryMode } = useLibraryWorkspace();
  const client = useQueryClient();
  const changes = getEagleWorkspaceCache(client, ownerId, libraryMode).operations;
  useSyncExternalStore(changes.subscribe, changes.getSnapshot, changes.getSnapshot);
  const api = useMemo(() => createAssetOperationsApi(libraryMode), [libraryMode]);
  const enqueue = useEnqueueAssetOperation();
  const action = useAssetOperationActions();
  const [error, setError] = useState<string | null>(null);
  const rows = changes.entries
    .filter((row) => {
      if (row.dismissed) return false;
      // The restore notice owns undo progress. Keep the original error/retry
      // available for a partially failed deletion.
      return (
        !row.undoId ||
        !changes.get(row.undoId) ||
        row.uncertain ||
        row.message ||
        row.failedIds.length > 0 ||
        Boolean(row.summary?.failed)
      );
    })
    .reverse();
  return (
    <div className={styles.stack}>
      {rows.map((row) => {
        const targetMode = row.summary?.targetMode ?? row.targetMode;
        const presentation = operationKindPresentation(
          row.kind,
          libraryMode,
          row.summary?.commandType,
          targetMode,
        );
        const done = (row.summary?.completed ?? 0) - (row.summary?.skipped ?? 0);
        const failed = row.summary?.failed ?? row.failedIds.length;
        const undoPending =
          action.isPending &&
          action.variables.action === 'undo' &&
          action.variables.operation.id === row.id;
        return (
          <OperationNotice
            key={row.id}
            onDismiss={() => changes.dismiss(row.id)}
            error={Boolean(failed || (!row.pending && row.message))}
            pending={row.pending}
            actionable={row.uncertain || presentation.compensation === 'RESTORE'}
            completedAt={row.completedAt}
          >
            <strong>
              {row.noticeAction ? noticeTitles[row.noticeAction]() : presentation.title}
            </strong>
            <span>
              {!presentation.executable
                ? t('不支持的操作类型，无法执行。')
                : row.uncertain
                  ? t('正在确认操作是否受理，请勿重复提交。')
                  : row.pending
                    ? !(row.summary?.total ?? row.expectedTotal)
                      ? t('正在处理…')
                      : t('正在处理 {{done}} / {{total}} 项', {
                          done,
                          total: row.summary?.total ?? row.expectedTotal,
                        })
                    : row.message && !row.summary
                      ? null
                      : failed
                        ? t('已完成 {{done}} 项，{{failed}} 项未完成', { done, failed })
                        : t('已完成 {{done}} 项', { done })}
            </span>
            {row.summary && row.summary.cancelled > 0 && (
              <span>{t('已取消 {{count}} 项', { count: row.summary.cancelled })}</span>
            )}
            {row.summary && (row.summary.skipped ?? 0) > 0 && (
              <span>
                {t('已跳过 {{count}} 项已移除的内容', { count: row.summary.skipped ?? 0 })}
              </span>
            )}
            {row.message && <span>{row.message}</span>}
            {row.summary?.errors.map((item) => (
              <span key={item.code}>
                {item.code === 'ASSET_CHANGED'
                  ? t('资源已改变，请重新选择。')
                  : item.code === 'NOT_FOUND' || item.code === 'ASSET_UNAVAILABLE'
                    ? t('部分内容不存在或不可访问，其余项目继续处理。')
                    : t('操作失败，请重试。')}{' '}
                ({item.count})
              </span>
            ))}
            {presentation.compensation === 'RESTORE' &&
              !row.undoId &&
              (row.pending || done > 0) && (
                <button
                  type="button"
                  disabled={action.isPending}
                  onClick={() =>
                    action.mutate({
                      operation: { id: row.id, kind: row.kind, libraryMode },
                      action: 'undo',
                    })
                  }
                >
                  {undoPending
                    ? t('正在提交撤销…')
                    : row.kind === 'DUPLICATE_CLEANUP'
                      ? t('恢复清理项（保留已合并信息）')
                      : t('撤销删除')}
                </button>
              )}
            {row.undoId && !changes.get(row.undoId) && (
              <span>{t('已申请撤销，可查看恢复进度。')}</span>
            )}
            {presentation.executable &&
              !row.pending &&
              (row.failedIds.length > 0 || (row.summary?.failed ?? 0) > 0) && (
                <button
                  type="button"
                  disabled={action.isPending}
                  onClick={() => {
                    if (
                      row.summary &&
                      (row.kind === 'METADATA_COMMAND' ||
                        row.kind === 'BACKGROUND_COMMAND' ||
                        row.kind === 'DUPLICATE_CLEANUP' ||
                        row.summary.undoOf ||
                        !row.failedIds.length)
                    )
                      action.mutate({ operation: row.summary, action: 'retry' });
                    else
                      void enqueue(
                        row.kind,
                        failedRequestIds(row.requestAssetIds, row.failedIds),
                        targetMode,
                      )
                        .then(() => changes.dismiss(row.id))
                        .catch(() => undefined);
                  }}
                >
                  {t('重试未完成项')}
                </button>
              )}
            {row.uncertain && presentation.executable && (
              <button
                type="button"
                onClick={() =>
                  void (
                    row.duplicateInput
                      ? createDuplicatesApi(libraryMode)
                          .cleanup(row.duplicateInput)
                          .then(() => api.list(true))
                          .then((rows) => rows.find((value) => value.id === row.id))
                      : row.kind === 'METADATA_COMMAND' || row.kind === 'BACKGROUND_COMMAND'
                        ? api.list(true).then((rows) => rows.find((value) => value.id === row.id))
                        : api.enqueue({
                            operationId: row.id,
                            kind: row.kind,
                            assetIds: row.requestAssetIds,
                            ...(targetMode ? { targetMode } : {}),
                          })
                  )
                    .then((result) => {
                      if (result) changes.observe(result);
                      void client.invalidateQueries({
                        queryKey: createEagleQueryKeys(ownerId, libraryMode).operations,
                      });
                    })
                    .catch((reason) =>
                      setError(reason instanceof Error ? reason.message : String(reason)),
                    )
                }
              >
                {t('重试确认')}
              </button>
            )}
            {onShowProgress && (row.pending || failed > 0) && (
              <button type="button" onClick={onShowProgress}>
                {t('查看进度')}
              </button>
            )}
          </OperationNotice>
        );
      })}
      {(error || action.error) && (
        <div role="alert" className={styles.notice}>
          {error ?? action.error?.message}
          <button
            type="button"
            onClick={() => {
              setError(null);
              action.reset();
            }}
          >
            {t('关闭')}
          </button>
        </div>
      )}
    </div>
  );
}

function OperationNotice({
  pending,
  actionable,
  error,
  completedAt,
  onDismiss,
  children,
}: {
  pending: boolean;
  actionable: boolean;
  error: boolean;
  completedAt?: number;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const [mountedAt] = useState(Date.now);
  const [progressExpired, setProgressExpired] = useState(false);
  const lifetime = actionable ? 6000 : 2200;
  const duration =
    error || (pending && actionable)
      ? null
      : pending
        ? 3000
        : Math.max(0, lifetime - Math.max(0, mountedAt - (completedAt ?? mountedAt)));
  // Hide progress locally. A late failure or uncertain receipt must still surface.
  const timer = useLibraryNoticeTimer(
    duration,
    pending ? () => setProgressExpired(true) : onDismiss,
  );
  if (pending && progressExpired && !actionable && !error) return null;
  return (
    <div {...timer} className={styles.notice} role={error ? 'alert' : 'status'}>
      {children}
      <button type="button" aria-label={t('关闭操作提示')} onClick={onDismiss}>
        {t('关闭')}
      </button>
    </div>
  );
}

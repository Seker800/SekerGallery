import { libraryLabel } from '../../lib/library-labels';
import { noticeTitles, operationKindPresentation } from './asset-operation-kind';
import { useAssetOperationActions } from './useAssetOperationActions';
import type { AssetOperationSummary } from '@sekereagle/library-core';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import { useQueryClient } from '@tanstack/react-query';
import { getEagleWorkspaceCache } from './eagle-workspace-cache';
import { t } from '../../i18n';

import styles from './EagleTaskCenter.module.css';

export function AssetOperationsPanel({
  operations,
  items,
  history = false,
}: {
  operations: AssetOperationSummary[];
  items: AssetOperationSummary[];
  history?: boolean;
}) {
  const { ownerId } = useLibraryWorkspace();
  const client = useQueryClient();
  const action = useAssetOperationActions();
  const state = (operation: AssetOperationSummary) =>
    !operationKindPresentation(operation.kind, operation.libraryMode, operation.commandType)
      .executable
      ? t('不支持的操作类型，无法执行。')
      : operation.running
        ? operation.kind === 'SEND'
          ? t('发送中…')
          : t('处理中…')
        : operation.queued
          ? t('排队中')
          : operation.failed
            ? operation.completed
              ? t('已部分完成（{{count}}项失败）', { count: operation.failed })
              : t('已停止（{{count}}项失败）', { count: operation.failed })
            : operation.cancelled
              ? t('已停止')
              : t('已完成');
  const errorLabel = (code: string) =>
    code === 'UNSUPPORTED_OPERATION_KIND'
      ? t('不支持的操作类型，无法执行。')
      : code === 'NOT_FOUND'
        ? t('部分内容不存在或不可访问，其余项目继续处理。')
        : code === 'AUTH_REQUIRED'
          ? t('账号状态已改变，请重新登录后重试。')
          : code === 'PRIVATE_LOCKED'
            ? t('请解锁私密内容后重试。')
            : code === 'ASSET_CHANGED'
              ? t('资源已改变，请重新选择。')
              : code === 'ASSET_UNAVAILABLE'
                ? t('资源已移除或不再可访问。')
                : code === 'TRANSACTION_TIMEOUT'
                  ? t('数据库事务等待超时，未提交的项目可以重试。')
                  : t('操作失败，请重试。');
  function card(operation: AssetOperationSummary) {
    const presentation = operationKindPresentation(
      operation.kind,
      operation.libraryMode,
      operation.commandType,
      operation.targetMode,
    );
    const notice = getEagleWorkspaceCache(client, ownerId, operation.libraryMode).operations.get(
      operation.id,
    )?.noticeAction;
    const title = notice ? noticeTitles[notice]() : presentation.title;
    return (
      <article
        key={operation.libraryMode + operation.id}
        className={styles.card}
        data-state={operation.state}
      >
        <header>
          <div className={styles.identity}>
            <h3>{title}</h3>
            <span className={styles.badge}>{libraryLabel(operation.libraryMode)}</span>
          </div>
          <strong className={styles.state}>{state(operation)}</strong>
        </header>
        {operation.total > 1 && (operation.running > 0 || operation.queued > 0) && (
          <progress
            aria-label={title}
            className={styles.bar}
            value={operation.completed + operation.failed + operation.cancelled}
            max={operation.total}
          />
        )}
        <div className={styles.cardBody}>
          <div className={styles.progress}>
            {operation.total > 1 && (
              <span>
                {t('已完成 {{value1}} / {{value2}} 项', {
                  value1: operation.completed,
                  value2: operation.total,
                })}
              </span>
            )}
            {!!operation.skipped && (
              <span>{t('已跳过 {{count}} 项已移除的内容', { count: operation.skipped })}</span>
            )}
            {operation.cancelled > 0 && (
              <span className={styles.wait}>
                {t('已取消 {{count}} 项', { count: operation.cancelled })}
              </span>
            )}
          </div>
          <div className={styles.actions}>
            {presentation.compensation === 'RESTORE' &&
              !operations.some(
                (row) => row.libraryMode === operation.libraryMode && row.undoOf === operation.id,
              ) &&
              (operation.completed > (operation.skipped ?? 0) ||
                operation.queued > 0 ||
                operation.running > 0) && (
                <button
                  type="button"
                  disabled={action.isPending}
                  onClick={() => action.mutate({ operation, action: 'undo' })}
                >
                  {operation.kind === 'TRASH' ? t('撤销删除') : t('恢复清理项（保留已合并信息）')}
                </button>
              )}
            {operation.failed > 0 && presentation.executable && (
              <button
                type="button"
                disabled={action.isPending}
                onClick={() => action.mutate({ operation, action: 'retry' })}
              >
                {t('重试失败任务')}
              </button>
            )}
            {(operation.queued > 0 || operation.running > 0) && presentation.executable && (
              <button
                type="button"
                disabled={action.isPending}
                onClick={() => action.mutate({ operation, action: 'cancel' })}
              >
                {t('停止排队')}
              </button>
            )}
          </div>
        </div>
        {operation.errors.length > 0 && (
          <details>
            <summary>{t('查看失败原因')}</summary>
            {operation.errors.map((error) => (
              <p key={error.code}>
                {errorLabel(error.code)} · {error.count}
              </p>
            ))}
          </details>
        )}
      </article>
    );
  }
  if (!items.length && !action.error) return null;
  return (
    <section className={styles.section} aria-label={history ? t('操作记录') : t('操作队列')}>
      {action.error && <p role="alert">{t('操作失败，请重试。')}</p>}
      {history ? (
        <details className={styles.operationHistory}>
          <summary>
            {t('操作记录')} · {items.length}
          </summary>
          <div className={styles.groups}>{items.map(card)}</div>
        </details>
      ) : (
        <div className={styles.groups}>{items.map(card)}</div>
      )}
    </section>
  );
}

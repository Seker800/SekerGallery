import { LIBRARY_MODES } from '@sekereagle/library-core';
import { libraryLabel } from '../../lib/library-labels';
import { createEagleQueryKeys } from './eagle-query-keys';
import { observeAcceptedOperation } from '../../lib/accepted-operation';

import { TaskQueueBrowser, type TaskQueueItem } from './TaskQueueBrowser';
import { AssetOperationsPanel } from './AssetOperationsPanel';
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  resolveTaskPresentation,
  type BackgroundSchedule,
  type TaskFamily,
} from '@sekereagle/library-core';
import type { LibraryMode } from '../../lib/library-api-scope';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import { getLocale, t } from '../../i18n';
import { EagleProcessingPage } from './EagleProcessingPage';
import { taskFamilyLabels, taskStatusLabel } from './task-center-labels';
import { TaskCard } from './LibraryTaskCard';
import {
  useLibraryTasks,
  taskLane,
  needsAttention,
  type LibraryTaskScope,
} from './useLibraryTasks';
import {
  IconActivity,
  IconAdjustments,
  IconAlertCircle,
  IconHistory,
  IconListDetails,
  IconServer,
  IconRefresh,
  IconArrowRight,
  IconCircleCheck,
} from '@tabler/icons-react';
import { EagleUploadQueuePanel } from './EagleUploadQueuePanel';
import { useSyncExternalStore } from 'react';
import type { LibraryUploadQueue } from '../../lib/library-upload-queue';
import styles from './EagleTaskCenter.module.css';

type UploadScope = { queue: LibraryUploadQueue; scope: string };
const pages = [
  ['now', () => t('当前任务'), IconActivity],
  ['attention', () => t('需要处理'), IconAlertCircle],
  ['background', () => t('后台处理'), IconListDetails],
  ['history', () => t('历史记录'), IconHistory],
  ['schedule', () => t('运行设置'), IconAdjustments],
  ['devices', () => t('设备与诊断'), IconServer],
] as const;
type Page = (typeof pages)[number][0];
export type LibraryTaskEntry = { page: Page; scope: LibraryTaskScope };

function CurrentRow({ item, open }: { item: TaskQueueItem; open?: () => void }) {
  const { group, mode, schedule, embedding } = item;
  const { status, reason } = resolveTaskPresentation(group, schedule, embedding);
  const waiting = group.waiting.find((w) => w.reason === reason);
  const time =
    reason === 'SCHEDULE' && schedule.mode === 'NIGHT'
      ? schedule.nightStart
      : waiting?.nextAt
        ? new Date(waiting.nextAt).toLocaleString(getLocale(), {
            timeZone: 'Asia/Shanghai',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })
        : null;
  const title = taskFamilyLabels(group.id)[0];
  return (
    <div className={styles.live} data-state={status}>
      <div>
        <h3>{title}</h3>
        <span className={styles.badge}>{libraryLabel(mode)}</span>
      </div>
      <div>
        <strong>{taskStatusLabel(group, schedule, embedding)}</strong>
        {time && (
          <span>
            {time} {t('北京时间')}
          </span>
        )}
        <span>{t('剩余 {{count}} 项', { count: group.running + group.queued })}</span>
        {open && (
          <button
            type="button"
            onClick={open}
            aria-label={t('查看 {{name}} 的详情', { name: libraryLabel(mode) + ' ' + title })}
          >
            <IconArrowRight size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
function UploadProgress({ queue, scope, compact }: UploadScope & { compact: boolean }) {
  const active = useSyncExternalStore(queue.subscribe, queue.getPendingCount);
  const paused = useSyncExternalStore(queue.subscribe, () => queue.paused);
  if (!active) return null;
  return compact ? (
    <p role="status">
      {paused ? t('已暂停') : t('正在导入')} · {t('剩余 {{count}} 项', { count: active })}
    </p>
  ) : (
    <EagleUploadQueuePanel queue={queue} scope={scope} />
  );
}
export function EagleTaskCenter({
  includePrivate = false,
  canManageProcessing = false,
  onReview,
  onOpenCenter,
  upload,
  initial,
}: {
  includePrivate?: boolean;
  canManageProcessing?: boolean;
  initial?: LibraryTaskEntry;
  onOpenCenter?: (entry: LibraryTaskEntry) => void;
  upload?: UploadScope;
  onReview?: () => void;
} = {}) {
  const { ownerId, libraryMode } = useLibraryWorkspace();
  const client = useQueryClient();
  const [scope, setScope] = useState<LibraryTaskScope>(
    initial?.scope ?? (onOpenCenter ? libraryMode : 'ALL'),
  );
  const [page, setPage] = useState<Page>(initial?.page ?? 'now');
  const [focus, setFocus] = useState<TaskQueueItem>();
  const showHistory = page === 'history';
  const { modes, apiFor, entries, cards, ops, pending, errors, modelIssue, fetching, refresh } =
    useLibraryTasks(includePrivate, scope, showHistory);
  const invalidate = (mode: LibraryMode) =>
    client.invalidateQueries({ queryKey: createEagleQueryKeys(ownerId, mode).taskCenter });
  const [draft, setDraft] = useState<BackgroundSchedule | null>(null);
  const [notice, setNotice] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  useEffect(() => {
    setDraft(null);
    setNotice('');
    setShowDetails(false);
  }, [ownerId, libraryMode, includePrivate, scope]);

  const save = useMutation({
    mutationFn: async (settings: BackgroundSchedule) => {
      const results = await Promise.allSettled(
        modes.map((mode) => apiFor(mode).updateEagleTaskSchedule(settings)),
      );
      const failed = modes.filter((_, i) => results[i].status === 'rejected');
      await Promise.all(modes.map(invalidate));
      if (failed.length)
        throw new Error(
          t('部分安排未保存，请核对各库当前设置后重试。') +
            ' ' +
            failed.map(libraryLabel).join('、'),
        );
    },
    onSuccess: () => {
      setDraft(null);
      setNotice(t('后台安排已保存'));
    },
  });
  const retry = useMutation({
    mutationFn: ({ mode, family }: { mode: LibraryMode; family: TaskFamily }) =>
      apiFor(mode).retryEagleTaskFamily(family),
    onSuccess: async (result, { mode }) => {
      if (observeAcceptedOperation(client, ownerId, mode, result)) {
        setNotice(t('任务已加入后台队列，可在任务中心查看进度。'));
        return;
      }
      setNotice(t('失败任务已重新排队'));
      await invalidate(mode);
    },
  });
  const start = useMutation({
    mutationFn: ({ mode, family }: { mode: LibraryMode; family: TaskFamily }) =>
      apiFor(mode).startEagleTaskFamily(family),
    onSuccess: async (result, { mode }) => {
      if (observeAcceptedOperation(client, ownerId, mode, result)) {
        setNotice(t('任务已加入后台队列，可在任务中心查看进度。'));
        return;
      }
      setNotice(t('已加入 {{value1}} 个本地人脸分析任务', { value1: result.queued }));
      await invalidate(mode);
    },
  });
  const policy = useMutation({
    mutationFn: ({ mode, ...input }: { mode: LibraryMode; family: TaskFamily; paused: boolean }) =>
      apiFor(mode).updateEagleTaskPolicy(input),
    onSuccess: async (_, { mode }) => {
      setNotice(t('后台安排已保存'));
      await invalidate(mode);
    },
  });
  const summary =
    entries.find((entry) => entry.mode === libraryMode)?.summary ?? entries[0]?.summary;
  const differentSchedules =
    entries.length > 1 &&
    entries.some(
      (entry) =>
        JSON.stringify(entry.summary.settings) !== JSON.stringify(entries[0].summary.settings),
    );
  const settings =
    draft ??
    (summary
      ? {
          mode: summary.settings.mode,
          nightStart: summary.settings.nightStart,
          nightEnd: summary.settings.nightEnd,
        }
      : null);

  const active = cards.filter((item) => taskLane(item) === 'active');
  const waiting = cards.filter((item) => taskLane(item) === 'waiting');
  const attention = cards.filter(needsAttention);
  const showUpload = upload && (scope === 'ALL' || scope === libraryMode);
  const uploadFailures = useSyncExternalStore(
    upload?.queue.subscribe ?? noopSubscribe,
    upload?.queue.getFailedCount ?? emptyCount,
  );
  const failedImport = !!showUpload && uploadFailures > 0;
  const count = attention.length + ops.failed.length + Number(failedImport);
  const paused = cards.filter(
    (item) =>
      item.group.queued &&
      !needsAttention(item) &&
      taskLane(item) === 'other' &&
      resolveTaskPresentation(item.group, item.schedule, item.embedding).section === 'PAUSED',
  );
  const reasons = [
    ...new Set(
      attention.map(({ group, schedule, embedding }) =>
        group.failed
          ? t('失败')
          : group.approval
            ? t('待审批')
            : taskStatusLabel(group, schedule, embedding),
      ),
    ),
  ];
  if ((ops.failed.length || failedImport) && !reasons.includes(t('失败'))) reasons.push(t('失败'));
  const idle = !active.length && !ops.active.length;
  const ready = !pending.length && !errors.length;
  const mutationError = save.error ?? policy.error ?? retry.error ?? start.error;
  const go = (view: Page, item?: TaskQueueItem) => {
    if (onOpenCenter) {
      onOpenCenter({ page: view, scope });
      return;
    }
    setFocus(item);
    setPage(view);
  };
  const details = (card: TaskQueueItem) => (
    <TaskCard
      key={card.mode + card.group.id}
      includePrivate={includePrivate}
      group={card.group}
      embedding={card.embedding}
      schedule={card.schedule}
      mode={card.mode}
      busy={retry.isPending || policy.isPending || start.isPending}
      pendingPolicy={
        policy.isPending &&
        policy.variables?.mode === card.mode &&
        policy.variables.family === card.group.id
          ? policy.variables.paused
            ? 'pause'
            : 'resume'
          : undefined
      }
      onStart={() => start.mutate({ mode: card.mode, family: card.group.id })}
      onRetry={() => retry.mutate({ mode: card.mode, family: card.group.id })}
      onPolicy={(paused) => policy.mutate({ mode: card.mode, family: card.group.id, paused })}
      onReview={card.mode === libraryMode ? onReview : undefined}
    />
  );
  const rows = (items: TaskQueueItem[]) =>
    items.map((item) => (
      <CurrentRow
        item={item}
        key={item.mode + item.group.id}
        open={onOpenCenter ? undefined : () => go('background', item)}
      />
    ));
  return (
    <section className={styles.center} data-compact={!!onOpenCenter} aria-label={t('任务中心')}>
      <header className={styles.header}>
        {onOpenCenter ? (
          <h2>
            {libraryLabel(libraryMode)} · {t('当前任务')}
          </h2>
        ) : (
          <>
            <h1>{t('任务中心')}</h1>
            <label className={styles.scope}>
              {t('查看范围')}
              <select
                value={scope}
                disabled={save.isPending}
                onChange={(event) => {
                  setScope(event.target.value as LibraryTaskScope);
                  setFocus(undefined);
                  save.reset();
                  retry.reset();
                  policy.reset();
                  start.reset();
                }}
              >
                <option value="ALL">{t('全部图库')}</option>
                {LIBRARY_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {libraryLabel(mode)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={fetching}
          aria-label={t('刷新')}
          title={t('刷新')}
        >
          <IconRefresh size={16} />
        </button>
      </header>
      {!onOpenCenter && (
        <nav className={styles.nav}>
          {pages.map(([id, label, Icon]) => (
            <button key={id} type="button" aria-pressed={page === id} onClick={() => go(id)}>
              <Icon size={16} />
              {label()}
              {id === 'attention' && !showHistory && count > 0 && <b>{count}</b>}
            </button>
          ))}
        </nav>
      )}
      {errors.length > 0 && (
        <div role="alert" className={styles.error}>
          {errors.map(({ mode, error }) => (
            <div key={mode}>
              {libraryLabel(mode)} · {error.message}
            </div>
          ))}
          <button type="button" onClick={() => void refresh(true)}>
            {t('重试加载')}
          </button>
          {entries.length > 0 && <p>{t('部分图库读取失败，当前合计仅包含已加载的图库。')}</p>}
        </div>
      )}
      {pending.length > 0 && (
        <p role="status">
          {t('正在读取 {{names}}…', { names: pending.map(libraryLabel).join('、') })}
        </p>
      )}
      {mutationError && (
        <p className={styles.error} role="alert">
          {mutationError.message}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {page === 'now' && (
        <div className={styles.current}>
          {showUpload && <UploadProgress {...upload} compact={!!onOpenCenter} />}
          <AssetOperationsPanel operations={ops.operations} items={ops.active} />
          {rows(active)}
          {ready && idle && !count && !waiting.length && !paused.length && (
            <IdleState queue={showUpload ? upload.queue : undefined} />
          )}
          {count > 0 && (
            <button className={styles.attention} type="button" onClick={() => go('attention')}>
              <IconAlertCircle size={17} />
              {t('有 {{count}} 组任务需要查看', { count })} · {reasons.join(' / ')}
              <IconArrowRight size={16} />
            </button>
          )}
          {waiting.length > 0 && (
            <>
              <div className={styles.subhead}>
                <h2>{t('等待自动执行')}</h2>
                {waiting.some((item) =>
                  item.group.waiting.some((w) => w.reason === 'SCHEDULE'),
                ) && (
                  <button type="button" onClick={() => go('schedule')}>
                    {t('调整时段')}
                  </button>
                )}
              </div>
              {rows(waiting)}
            </>
          )}
          {paused.length > 0 && (
            <details className={styles.paused}>
              <summary>{t('已暂停 {{count}} 组任务', { count: paused.length })}</summary>
              {paused.map(({ group, mode, schedule }) => (
                <div key={mode + group.id} className={styles.scheduleRow}>
                  <span>
                    {libraryLabel(mode)} · {taskFamilyLabels(group.id)[0]} ·{' '}
                    {t('剩余 {{count}} 项', { count: group.queued })}
                  </span>
                  {schedule.mode === 'MANUAL' ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenCenter) onOpenCenter({ page: 'schedule', scope: mode });
                        else {
                          setScope(mode);
                          go('schedule');
                        }
                      }}
                    >
                      {t('调整时段')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        go(
                          'background',
                          cards.find((item) => item.group === group),
                        )
                      }
                    >
                      {t('查看详情')}
                    </button>
                  )}
                </div>
              ))}
            </details>
          )}
          {onOpenCenter && (
            <button
              type="button"
              className={styles.more}
              onClick={() => onOpenCenter({ page: 'now', scope: 'ALL' })}
            >
              {t('打开任务中心')} <IconArrowRight size={16} />
            </button>
          )}
        </div>
      )}
      {['attention', 'background', 'devices'].includes(page) && (
        <>
          {modelIssue && (
            <p role="alert" className={styles.error}>
              {modelIssue === 'DRIFTED'
                ? t('模型节点配置不匹配，向量任务等待修复；其他处理继续。')
                : t('模型节点连接中断，向量任务等待恢复；其他处理继续。')}
            </p>
          )}
        </>
      )}
      {page === 'attention' && (
        <div className={styles.current}>
          {failedImport && <EagleUploadQueuePanel queue={upload.queue} scope={upload.scope} />}
          <AssetOperationsPanel operations={ops.operations} items={ops.failed} />
          {attention.map(details)}
          {ready && !count && <p>{t('没有需要你处理的任务')}</p>}
        </div>
      )}
      {(page === 'background' || showHistory) && (
        <>
          {showHistory && (
            <AssetOperationsPanel operations={ops.operations} items={ops.recent} history />
          )}
          <div className={styles.legend}>
            <span>
              {showHistory
                ? t('已完成的后台步骤')
                : t('这里统计处理步骤，同一张图片可能包含多个步骤。')}
            </span>
            {!showHistory && entries.length > 0 && (
              <span>
                {entries.every((entry) => entry.summary.worker === 'ONLINE')
                  ? t('处理服务在线')
                  : t('处理服务离线')}
              </span>
            )}
          </div>
          {ready && !cards.length && (
            <p>
              {showHistory ? t('暂无已完成记录') : t('暂时没有后台工作。新任务会自动出现在这里。')}
            </p>
          )}
          {!!cards.length && (
            <TaskQueueBrowser
              key={scope + page}
              history={showHistory}
              items={cards}
              initialItem={focus}
              renderDetails={details}
            />
          )}
        </>
      )}
      {page === 'schedule' && (
        <div className={styles.current}>
          <h2>{t('后台安排')}</h2>
          <p>{t('缩略图和预览优先处理。以下安排控制智能搜索、人物识别等后台分析。')}</p>
          {entries.map(({ mode, summary: { settings } }) => (
            <div key={mode} className={styles.scheduleRow}>
              <strong>{libraryLabel(mode)}</strong>
              <span>
                {settings.mode === 'ALWAYS'
                  ? t('随时处理')
                  : settings.mode === 'MANUAL'
                    ? t('已暂停')
                    : settings.nightStart + '–' + settings.nightEnd + ' ' + t('北京时间')}
              </span>
              {scope === 'ALL' && (
                <button type="button" disabled={save.isPending} onClick={() => setScope(mode)}>
                  {t('单独设置')}
                </button>
              )}
            </div>
          ))}
          {settings && (
            <section className={styles.settings}>
              <form
                className={styles.schedule}
                onSubmit={(event) => {
                  event.preventDefault();
                  setNotice('');
                  save.mutate(settings);
                }}
              >
                <label>
                  {scope === 'ALL' ? t('全部图库的后台运行方式') : t('后台运行方式')}
                  <select
                    value={differentSchedules && !draft ? '' : settings.mode}
                    onChange={(event) => setDraft({ ...settings, mode: event.target.value })}
                  >
                    {differentSchedules && !draft && (
                      <option value="" disabled>
                        {t('选择统一安排')}
                      </option>
                    )}
                    <option value="ALWAYS">{t('随时处理')}</option>
                    <option value="NIGHT">{t('按时段处理')}</option>
                    <option value="MANUAL">{t('暂停')}</option>
                  </select>
                </label>
                {(!differentSchedules || draft) && settings.mode === 'NIGHT' && (
                  <>
                    <label>
                      {t('开始时间')}
                      <input
                        type="time"
                        required
                        value={settings.nightStart}
                        onChange={(event) =>
                          setDraft({ ...settings, nightStart: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      {t('结束时间')}
                      <input
                        type="time"
                        required
                        value={settings.nightEnd}
                        onChange={(event) =>
                          setDraft({ ...settings, nightEnd: event.target.value })
                        }
                      />
                    </label>
                    <span>{t('北京时间')}</span>
                  </>
                )}
                <button
                  type="submit"
                  disabled={
                    save.isPending ||
                    entries.length !== modes.length ||
                    !!errors.length ||
                    (differentSchedules && !draft)
                  }
                >
                  {save.isPending ? t('保存中…') : t('保存安排')}
                </button>
                {differentSchedules && (
                  <p>{t('各图库安排不同。选择新的运行方式后，保存会统一应用到全部图库。')}</p>
                )}
                <p>
                  {t(
                    '暂停后不再领取新的分析任务，当前步骤完成后停下；基础浏览、地图索引和必要清理继续运行。',
                  )}
                </p>
              </form>
            </section>
          )}
        </div>
      )}
      {page === 'devices' && (
        <>
          {entries.map(({ mode, summary }) => (
            <p key={mode}>
              {libraryLabel(mode)} ·{' '}
              {summary.worker === 'ONLINE' ? t('处理服务在线') : t('处理服务离线')}
            </p>
          ))}
          {summary?.compute && (
            <section aria-label={t('计算设备')} className={styles.compute}>
              <strong>{t('计算设备')}</strong>
              {summary.compute.nodes.map((node) => (
                <div key={node.id}>
                  <span>{node.name}</span>
                  <span>
                    {node.health === 'OFFLINE'
                      ? t('离线')
                      : node.health === 'DRIFTED'
                        ? t('配置不匹配')
                        : !node.enabled
                          ? t('停止接单')
                          : t('在线')}
                  </span>
                  <span>
                    {t('运行中')} {node.inFlight} / {node.concurrency}
                  </span>
                  <span>
                    {node.operations
                      .map((op) =>
                        op === 'embedding'
                          ? t('图片向量')
                          : op === 'image'
                            ? t('图片处理')
                            : op === 'pyramid'
                              ? t('大图切片')
                              : op === 'video'
                                ? t('视频转码')
                                : t('人物'),
                      )
                      .join(' · ')}
                  </span>
                </div>
              ))}
              <small>{t('设备分工可由 Agent 调整；图库的暂停与时段安排仍然生效。')}</small>
            </section>
          )}
          {canManageProcessing && (
            <section className={styles.settings}>
              <h2>{t('处理记录')}</h2>
              <button
                type="button"
                aria-expanded={showDetails}
                onClick={() => setShowDetails(!showDetails)}
              >
                {t('查看详细处理记录')}
              </button>
              {showDetails && <EagleProcessingPage canManageProcessing />}
            </section>
          )}
          <details className={styles.external}>
            <summary>{t('其他设备与维护')}</summary>
            <p>
              {t(
                '手机传输由手机的传输列表管理。独立封面维护和宿主备份尚未接入此处的实时状态，不计入上方进度。',
              )}
            </p>
            <p>
              {t('Eagle 批量导入由导入端管理，尚未接入实时状态；历史记录不计入这里的运行任务。')}
            </p>
          </details>
        </>
      )}
    </section>
  );
}

function IdleState({ queue }: { queue?: LibraryUploadQueue }) {
  const pending = useSyncExternalStore(
    queue?.subscribe ?? noopSubscribe,
    queue?.getPendingCount ?? emptyCount,
  );
  return pending ? null : (
    <div className={styles.idle}>
      <IconCircleCheck size={24} />
      <h2>{t('当前没有进行中的任务')}</h2>
    </div>
  );
}
const noopSubscribe = () => () => {};
const emptyCount = () => 0;

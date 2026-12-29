import { libraryLabel } from '../../lib/library-labels';
import { TaskTransitionHistory } from './TaskTransitionHistory';
import {
  resolveTaskPresentation,
  resolveTaskManagement,
  type BackgroundSchedule,
  type TaskGroup,
  type TaskCenterOverview,
  type LibraryMode,
} from '@sekereagle/library-core';
import { getLocale, t } from '../../i18n';
import {
  taskExecutionLabel,
  taskStatus,
  taskStatusLabel,
  taskFamilyLabels,
  taskStepLabel,
  taskWaitLabel,
} from './task-center-labels';
import styles from './EagleTaskCenter.module.css';
export function TaskCard({
  includePrivate,
  group,
  embedding,
  schedule,
  mode,
  busy,
  pendingPolicy,
  onRetry,
  onStart,
  onPolicy,
  onReview,
}: {
  includePrivate: boolean;
  group: TaskGroup;
  embedding?: TaskCenterOverview['embedding'];
  schedule: BackgroundSchedule;
  mode: LibraryMode;
  busy: boolean;
  pendingPolicy?: 'pause' | 'resume';
  onRetry: () => void;
  onStart: () => void;
  onPolicy: (paused: boolean) => void;
  onReview?: () => void;
}) {
  const [title, , dependency, compute] = taskFamilyLabels(group.id);
  const remaining = group.queued + group.running;
  const management = resolveTaskManagement(group, schedule);
  const state = taskStatus(group, schedule, embedding);
  const activeSteps = group.steps.filter((step) => step.running > 0);
  const decision = resolveTaskPresentation(group, schedule, embedding);
  const wait = group.waiting.find((item) => item.reason === decision.reason);
  const execution = taskExecutionLabel(group, schedule);
  const isWaiting =
    (remaining + group.failed > 0 || (group.unscanned ?? 0) > 0) && group.running === 0;
  const executionAsReason =
    isWaiting && (management.execution === 'DISABLED' || management.execution === 'PAUSED');
  const scheduledWait = isWaiting && wait?.reason === 'SCHEDULE' && schedule.mode === 'NIGHT';
  let reason: string | null = null;
  if (executionAsReason) {
    reason = execution === taskStatusLabel(group, schedule, embedding) ? null : execution;
  } else if (isWaiting && wait) {
    reason = taskWaitLabel(wait.reason);
    if (reason === taskStatusLabel(group, schedule, embedding)) reason = null;
    if (scheduledWait) reason = execution + ' ' + t('北京时间');
  }
  if (
    isWaiting &&
    management.execution === 'PAUSED' &&
    schedule.mode === 'MANUAL' &&
    state === 'STOPPED'
  )
    reason = t('图库已暂停');
  return (
    <article className={styles.card} data-state={state}>
      <header>
        <div className={styles.identity}>
          <h3>{title}</h3>
          <span className={styles.badge}>{libraryLabel(mode)}</span>
        </div>
        {group.id === 'APPROVALS' && group.approval > 0 ? (
          <strong className={styles.state}>
            {t('待审批')} {group.approval}
          </strong>
        ) : (
          <strong className={styles.state}>{taskStatusLabel(group, schedule, embedding)}</strong>
        )}
      </header>
      <div className={styles.cardBody}>
        <div className={styles.progress}>
          {(group.unscanned ?? 0) > 0 && (
            <span>{t('未扫描 {{count}} 张', { count: group.unscanned })}</span>
          )}
          {group.completed > 0 && remaining === 0 && !group.failed && (
            <span>
              {t('已完成')} {group.completed}
            </span>
          )}
          {remaining > 0 && group.id !== 'APPROVALS' && (
            <span>{t('剩余 {{count}} 项', { count: remaining })}</span>
          )}
          {group.failed > 0 && state !== 'STOPPED' && (
            <span className={styles.error}>
              {t('失败')} {group.failed}
            </span>
          )}
          {group.running > 0 && group.steps.length > 1 && activeSteps.length > 0 ? (
            <span className={styles.activeStep} aria-label={t('当前执行步骤')}>
              {activeSteps.map((step) => taskStepLabel(step.id)).join(' · ')}
            </span>
          ) : reason ? (
            <span className={styles.wait}>{reason}</span>
          ) : null}
          {group.id === 'APPROVALS' && group.approval > 0 && !onReview && (
            <span className={styles.wait}>{t('请进入对应图库审批。')}</span>
          )}
        </div>
        <div className={styles.actions}>
          {management.canStart && (
            <button type="button" disabled={busy} onClick={onStart}>
              {t('扫描未分析照片')}
            </button>
          )}
          {management.canRetry && (
            <button type="button" disabled={busy} onClick={onRetry}>
              {t('重试失败任务')}
            </button>
          )}
          {group.id === 'APPROVALS' && group.approval > 0 && onReview && (
            <button type="button" onClick={onReview}>
              {t('去审批')}
            </button>
          )}
          {management.canPause && (
            <button type="button" disabled={busy} onClick={() => onPolicy(!management.paused)}>
              {pendingPolicy === 'pause'
                ? t('正在暂停…')
                : pendingPolicy === 'resume'
                  ? t('正在继续…')
                  : management.paused
                    ? t('继续这项工作')
                    : t('暂停这项工作')}
            </button>
          )}
        </div>
      </div>
      {group.id !== 'APPROVALS' && (
        <details>
          <summary>{t('查看处理步骤')}</summary>
          <dl className={styles.facts}>
            <div>
              <dt>{t('依赖')}</dt>
              <dd>{dependency}</dd>
            </div>
            <div>
              <dt>{t('运算')}</dt>
              <dd>{compute}</dd>
            </div>
            {!executionAsReason && !scheduledWait && (
              <div>
                <dt>{t('执行')}</dt>
                <dd>{execution}</dd>
              </div>
            )}
          </dl>
          {group.waiting.map((item) => (
            <p key={`${item.reason}:${item.nextAt}`} className={styles.wait}>
              {taskWaitLabel(item.reason)} · {item.count}
              {item.nextAt && (
                <>
                  {' '}
                  ·{' '}
                  {new Date(item.nextAt).toLocaleString(getLocale(), {
                    timeZone: 'Asia/Shanghai',
                    month: 'numeric',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  })}{' '}
                  {t('北京时间')}
                </>
              )}
            </p>
          ))}
          <ul>
            {group.steps.map((step) => (
              <li key={step.id}>
                <span>{taskStepLabel(step.id)}</span>
                <span>
                  {t('已完成')} {step.completed} · {t('运行中')} {step.running} · {t('等待')}{' '}
                  {step.queued} · {t('失败')} {step.failed}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <TaskTransitionHistory mode={mode} family={group.id} includePrivate={includePrivate} />
    </article>
  );
}

import type { AssetOperationSummary } from '@sekereagle/library-core';

type Progress = Pick<
  AssetOperationSummary,
  'id' | 'completed' | 'queued' | 'running' | 'failed' | 'cancelled'
>;

/** Request pacing only: progress and explicit invalidation always restart fast observation. */
export function createOperationPollSchedule() {
  let localStartedAt: number | undefined;
  let signature = '',
    changedAt = 0,
    errorRevision = 0,
    errors = 0;
  return (
    rows: readonly Progress[] | undefined,
    pending: boolean,
    error: number,
    now = Date.now(),
  ) => {
    if (error) {
      if (error !== errorRevision) errors++;
      errorRevision = error;
      return Math.min(60000, 5000 * 2 ** Math.min(4, errors - 1));
    }
    errors = 0;
    const next = JSON.stringify([
      pending,
      rows?.map(({ id, completed, queued, running, failed, cancelled }) => [
        id,
        completed,
        queued,
        running,
        failed,
        cancelled,
      ]),
    ]);
    if (next !== signature) {
      signature = next;
      changedAt = now;
    }
    const active = rows?.some((row) => row.running || row.queued);
    if (!pending || !active) localStartedAt = undefined;
    if (!pending && !active) return false;
    // Local batches often finish shortly after the coalesced admission read.
    // Use the existing visible observer, then return to normal pacing even
    // when a long-running task keeps making progress.
    if (pending && active) {
      localStartedAt ??= now;
      const elapsed = now - localStartedAt;
      const moving = rows?.some((row) => row.completed > 0 && (row.queued || row.running));
      if (elapsed < 1000 || (moving && elapsed < 5000)) return 1000;
      if (elapsed < 3500) return 2500;
    }
    const unchangedFor = now - changedAt;
    return unchangedFor >= 30000 ? 10000 : 5000;
  };
}

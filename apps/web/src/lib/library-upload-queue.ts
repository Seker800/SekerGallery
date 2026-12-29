import { hashKey, type QueryKey } from '@tanstack/react-query';
import { getBrowserSessionSignal } from './api-client';
import type { EagleUploadSessionStatus } from './eagle-api';
import { t } from '../i18n';

export interface EagleUploadItem {
  id: number;
  scope: string;
  name: string;
  size: number;
  percent: number;
  state: 'queued' | 'checking' | 'uploading' | 'uploaded' | 'duplicate' | 'completed' | 'failed';
  phase?: 'validating';
  error?: string;
  duplicatePrivate?: boolean;
}
export interface UploadFinalization {
  sessionId: string;
}
export interface UploadOutcome extends Partial<UploadFinalization> {
  duplicate?: boolean;
  privateMatch?: boolean;
}
export type UploadProgress = (value: {
  percent: number;
  phase?: 'checking' | 'validating';
}) => void;
export type UploadStatusPoll = (
  sessionIds: string[],
  signal: AbortSignal,
) => Promise<EagleUploadSessionStatus[]>;
type Job = {
  run: (signal: AbortSignal) => Promise<UploadOutcome | void>;
  key: QueryKey;
  batch?: TransferBatch;
};
type TransferBatch = {
  ids: number[];
  cursor: number;
  remaining: number;
  signal: AbortSignal;
  resolve: () => void;
};

/** Matches the concurrency used by mainstream transfer tools for one browser origin. */
export const UPLOAD_FILE_CONCURRENCY = 4;
const FINALIZATION_POLL_MS = 1_500;
const FINALIZATION_DEADLINE_MS = 10 * 60_000;

/** One observable queue per owner and library, independent of mounted views. */
export class LibraryUploadQueue {
  #items: EagleUploadItem[] = [];
  #jobs = new Map<number, Job>();
  #listeners = new Set<() => void>();
  #version = 0;
  #nextId = 0;
  #positions = new Map<number, number>();
  #ready: TransferBatch[] = [];
  #running = 0;
  #dirty = new Map<string, QueryKey>();
  #lastRefresh = -Infinity;
  #lastPoll = 0;
  #earlyFollowup = false;
  #refreshing?: Promise<unknown>;
  #controller = new AbortController();
  readonly #session = getBrowserSessionSignal();
  #poll?: UploadStatusPoll;
  #pendingFinalizations = new Map<number, { sessionId: string; deadline: number }>();
  #pollTimer?: ReturnType<typeof setTimeout>;
  #polling = false;

  #active = new Set<number>();
  #failed = new Set<number>();
  #releaseRetain?: () => void;
  #paused = false;

  constructor(
    private readonly invalidate: (key: QueryKey) => Promise<unknown>,
    private readonly retain: () => () => void,
    private readonly preview?: () => Promise<unknown>,
  ) {
    this.#session.addEventListener('abort', this.clear, { once: true });
  }
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  get items() {
    return this.#items;
  }
  /** Stable scalar snapshot for useSyncExternalStore; items stay in place. */
  getVersion = () => this.#version;
  getPendingCount = () => this.#active.size;
  getFailedCount = () => this.#failed.size;
  /** Compatibility read for tests and non-React callers. */
  snapshot = () => this.#items;
  #emit() {
    this.#version += 1;
    this.#listeners.forEach((listener) => listener());
  }
  #publish(items: EagleUploadItem[]) {
    this.#items = items;
    this.#positions = new Map(items.map((item, i) => [item.id, i]));
    this.#emit();
  }
  #update(id: number, patch: Partial<EagleUploadItem>) {
    const index = this.#positions.get(id);
    if (index === undefined) return;
    const current = this.#items[index];
    if (
      Object.entries(patch).every(([key, value]) => current[key as keyof EagleUploadItem] === value)
    )
      return;
    this.#items[index] = { ...current, ...patch };
    this.#emit();
  }
  clear = () => {
    this.#controller.abort();
    this.#controller = new AbortController();
    for (const job of this.#jobs.values()) job.batch?.resolve();
    this.#ready = [];
    this.#lastBatch = undefined;
    this.#dirty.clear();
    this.#lastPoll = 0;
    this.#lastRefresh = -Infinity;
    this.#earlyFollowup = false;
    this.#jobs.clear();
    this.#active.clear();
    this.#failed.clear();
    this.#pendingFinalizations.clear();
    this.#paused = false;

    if (this.#pollTimer !== undefined) clearTimeout(this.#pollTimer);
    this.#pollTimer = undefined;
    this.#releaseRetain?.();
    this.#releaseRetain = undefined;
    this.#publish([]);
  };
  dispose() {
    this.#session.removeEventListener('abort', this.clear);
    this.clear();
  }
  get paused() {
    return this.#paused;
  }
  /** Aborts with the browser session and with clear()/dispose(). */
  get signal() {
    return AbortSignal.any([this.#session, this.#controller.signal]);
  }
  pauseAll = () => {
    if (this.#paused) return;
    this.#paused = true;
    this.#emit();
  };
  resumeAll = () => {
    if (!this.#paused) return;
    this.#paused = false;
    this.#pump();
    this.#emit();
  };
  retryAllFailed = (scope?: string) =>
    this.enqueue(
      this.#items
        .filter((item) => item.state === 'failed' && (!scope || item.scope === scope))
        .map((item) => item.id),
    );
  add(
    files: File[],
    key: QueryKey,
    run: (
      file: File,
      progress: UploadProgress,
      signal: AbortSignal,
    ) => Promise<UploadOutcome | void>,
    poll?: UploadStatusPoll,
  ) {
    this.#session.throwIfAborted();
    if (poll) this.#poll = poll;
    const scope = hashKey(key);
    const added = files.map((file) => {
      const id = ++this.#nextId;
      this.#jobs.set(id, {
        key,
        run: (signal) =>
          run(
            file,
            (progress) =>
              this.#update(
                id,
                progress.phase === 'checking'
                  ? { state: 'checking', percent: 0, phase: undefined }
                  : progress.phase === 'validating'
                    ? { state: 'uploaded', percent: 100, phase: 'validating' }
                    : { state: 'uploading', percent: progress.percent },
              ),
            signal,
          ),
      });
      return {
        id,
        scope,
        name: file.name,
        size: file.size,
        percent: 0,
        state: 'queued' as const,
      };
    });
    for (const item of added) {
      this.#positions.set(item.id, this.#items.length);
      this.#items.push(item);
    }
    return this.enqueue(added.map((item) => item.id));
  }
  enqueue = (ids: number[]) => {
    const signal = AbortSignal.any([this.#session, this.#controller.signal]);
    if (signal.aborted) return Promise.resolve();
    if (!this.#active.size) {
      this.#lastRefresh = -Infinity;
      this.#earlyFollowup = true;
    }
    const batch: TransferBatch = { ids: [], signal, cursor: 0, remaining: 0, resolve: () => {} };
    const settled = new Promise<void>((resolve) => {
      batch.resolve = resolve;
    });
    for (const id of ids) {
      const job = this.#jobs.get(id);
      if (!job || job.batch) continue;
      job.batch = batch;
      batch.ids.push(id);
      this.#active.add(id);
      this.#failed.delete(id);
      this.#update(id, { state: 'queued', percent: 0, phase: undefined, error: undefined });
    }
    batch.remaining = batch.ids.length;
    if (!batch.remaining) return Promise.resolve();
    this.#retainWork();
    this.#ready.push(batch);
    this.#emit();
    this.#pump();
    return settled
      .then(async () => {
        if (!signal.aborted) await this.#refresh();
      })
      .finally(() => this.#releaseIfIdle());
  };
  // Round robin by import, with the next slot offered to a newly arrived batch
  // before repeating the previous batch. A busy transfer never gets cancelled.
  #lastBatch?: TransferBatch;
  #pump() {
    while (!this.#paused && this.#running < UPLOAD_FILE_CONCURRENCY && this.#ready.length) {
      if (this.#ready.length > 1 && this.#ready[0] === this.#lastBatch)
        this.#ready.push(this.#ready.shift()!);
      const batch = this.#ready.shift()!;
      this.#lastBatch = batch;
      const id = batch.ids[batch.cursor++];
      if (batch.cursor < batch.ids.length) this.#ready.push(batch);
      else this.#lastBatch = undefined;
      this.#running++;
      void this.#transfer(id, batch.signal).finally(() => {
        this.#running--;
        this.#pump();
      });
    }
  }
  async #transfer(id: number, signal: AbortSignal) {
    const job = this.#jobs.get(id)!;
    this.#update(id, { state: 'uploading', percent: 0, phase: undefined });
    try {
      signal.throwIfAborted();
      const outcome = await job.run(signal);
      signal.throwIfAborted();
      if (outcome?.duplicate) {
        this.#finish(id, 'duplicate', undefined, outcome.privateMatch === true);
      } else if (outcome?.sessionId) {
        this.#pendingFinalizations.set(id, {
          sessionId: outcome.sessionId,
          deadline: Date.now() + FINALIZATION_DEADLINE_MS,
        });
        this.#update(id, { state: 'uploaded', percent: 100, phase: undefined });
        this.#schedulePoll();
      } else this.#finish(id, 'completed');
    } catch (error) {
      if (!signal.aborted) this.#finish(id, 'failed', errorMessage(error));
    }
  }
  async #refresh() {
    if (this.#refreshing) await this.#refreshing;
    if (!this.#dirty.size) return;
    const keys = Array.from(this.#dirty.values());
    this.#dirty.clear();
    this.#lastRefresh = Date.now();
    this.#refreshing = Promise.all(keys.map((key) => this.invalidate(key))).finally(() => {
      this.#refreshing = undefined;
    });
    await this.#refreshing;
  }
  dismiss(scope: string) {
    const ids = new Set(
      this.#items
        .filter(
          (item) =>
            item.scope === scope &&
            (item.state === 'completed' || item.state === 'duplicate' || item.state === 'failed'),
        )
        .map((item) => item.id),
    );
    ids.forEach((id) => {
      this.#jobs.delete(id);
      this.#failed.delete(id);
    });
    this.#publish(this.#items.filter((item) => !ids.has(item.id)));
  }
  #finish(
    id: number,
    state: 'completed' | 'duplicate' | 'failed',
    error?: string,
    duplicatePrivate = false,
  ) {
    const job = this.#jobs.get(id)!;
    const batch = job.batch!;
    job.batch = undefined;
    if (state !== 'failed') this.#dirty.set(hashKey(job.key), job.key);
    if (!--batch.remaining) batch.resolve();
    this.#pendingFinalizations.delete(id);
    this.#active.delete(id);
    if (state === 'failed') this.#failed.add(id);
    if (state !== 'failed') this.#jobs.delete(id);
    this.#update(id, {
      state,
      ...(state !== 'failed' ? { percent: 100 } : {}),
      ...(error ? { error } : {}),
      ...(state === 'duplicate' ? { duplicatePrivate } : {}),
    });
    // A paused queue with nothing left to transfer must not silently pause new imports later.
    if (!this.#active.size && this.#paused) {
      this.#paused = false;

      this.#emit();
    }
  }
  #retainWork() {
    if (!this.#releaseRetain) this.#releaseRetain = this.retain();
  }
  #releaseIfIdle() {
    if (this.#active.size || !this.#releaseRetain) return;
    this.#releaseRetain();
    this.#releaseRetain = undefined;
  }
  #schedulePoll() {
    if (this.#pollTimer !== undefined || this.#polling) return;
    if (!this.#poll || !this.#pendingFinalizations.size) return;
    this.#pollTimer = setTimeout(
      () => {
        this.#pollTimer = undefined;
        void this.#pollPending();
      },
      this.#lastPoll ? Math.max(250, this.#lastPoll + FINALIZATION_POLL_MS - Date.now()) : 250,
    );
  }
  async #pollPending() {
    if (this.#polling || !this.#poll || !this.#pendingFinalizations.size) return;
    const signal = AbortSignal.any([this.#session, this.#controller.signal]);
    if (signal.aborted) return;
    this.#polling = true;
    this.#lastPoll = Date.now();
    let progressed = false;
    try {
      const entries = [...this.#pendingFinalizations.entries()];
      const statuses = await this.#poll(
        entries.map(([, pending]) => pending.sessionId),
        signal,
      );
      const byId = new Map(statuses.map((status) => [status.id, status]));
      for (const [itemId, pending] of entries) {
        if (!this.#pendingFinalizations.has(itemId)) continue;
        const status = byId.get(pending.sessionId);
        if (status?.status === 'COMPLETED' && status.eagleAssetId) {
          if (!status.objectCleanupPending) progressed = true;
          this.#finish(itemId, status.objectCleanupPending ? 'duplicate' : 'completed');
        } else if (status?.status === 'ABORTED') {
          this.#finish(itemId, 'failed', status.lastError || t('上传文件校验已取消。'));
        } else if (
          status?.status === 'FAILED' &&
          ((status.finalizationAttempts ?? 0) >= 10 || status.objectCleanupPending)
        ) {
          this.#finish(itemId, 'failed', status.lastError || t('上传文件校验失败。'));
        }
      }
    } catch {
      // Transient poll failures retry on the next tick; the deadline bounds the wait.
    } finally {
      for (const [id, pending] of this.#pendingFinalizations) {
        if (Date.now() >= pending.deadline)
          this.#finish(id, 'failed', t('服务器仍在确认入库，请稍后在图库中查看。'));
      }
      this.#polling = false;
      if (!signal.aborted && progressed && this.#active.size) {
        // One short follow-up catches the tail of a small burst. No rapid
        // polling for a stalled server or sustained large imports.
        if (this.#earlyFollowup) {
          this.#lastPoll = 0;
          this.#earlyFollowup = false;
        }
        if (Date.now() - this.#lastRefresh >= FINALIZATION_POLL_MS && !this.#refreshing) {
          if (this.preview) {
            this.#lastRefresh = Date.now();
            this.#refreshing = this.preview()
              .catch(() => undefined)
              .finally(() => {
                this.#refreshing = undefined;
              });
          } else void this.#refresh().catch(() => undefined);
        }
      }
      if (this.#pendingFinalizations.size) this.#schedulePoll();
      else this.#lastPoll = 0;
    }
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : t('导入失败');
}

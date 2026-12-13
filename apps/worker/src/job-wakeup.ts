import type { EagleMediaJobKind, EagleProcessingLane } from '@prisma/client';
import {
  DEFAULT_BACKGROUND_SCHEDULE,
  PHOTO_SOURCE_DETAILS_PROCESSOR_VERSION,
  VIDEO_PLAYBACK_PROCESSOR_VERSION,
  type BackgroundSchedule,
  type LibraryMode,
  nextBackgroundTime,
  WORKSPACE_CHANGE_CHANNEL,
  parseWorkspaceChange,
  type WorkspaceChangeEvent,
} from '@sekereagle/library-core';
import { Client, type Notification } from 'pg';

export const WORKER_WAKEUP_CHANNEL = 'sekereagle_worker_wakeup';
export const OBJECT_DELETION_WAKEUP_CHANNEL = 'sekereagle_object_deletion_wakeup';
const FALLBACK_POLL_MS = 30_000;

export interface PendingWakeCandidate {
  availableAt: Date;
  lane: EagleProcessingLane;
  kind: EagleMediaJobKind;
}

interface WakeScope {
  ownerId: string;
  libraryMode: LibraryMode;
}

export interface PendingMediaWakeRow extends PendingWakeCandidate, WakeScope {
  processorVersion: string;
}

interface PendingWork {
  mediaCandidates: readonly PendingMediaWakeRow[];
  tagBuilds: readonly (WakeScope & { availableAt: Date | null })[];
  settings: readonly (WakeScope & BackgroundSchedule)[];
  runVideoTranscoding: boolean;
  runBackgroundProcessing: boolean;
  embeddingReady: boolean;
}

const wakeScope = ({ ownerId, libraryMode }: WakeScope) => JSON.stringify([ownerId, libraryMode]);

/** Inputs already exclude paused families. Scheduling never grants a job lease. */
export function nextPendingWakeAt(work: PendingWork, now: Date): Date | null {
  const schedules = new Map<string, BackgroundSchedule>();
  for (const row of work.settings) {
    const mode = row.mode === 'ALWAYS' || row.mode === 'MANUAL' ? row.mode : 'NIGHT';
    schedules.set(wakeScope(row), { mode, nightStart: row.nightStart, nightEnd: row.nightEnd });
  }
  const scheduleFor = (scope: WakeScope) =>
    schedules.get(wakeScope(scope)) ?? DEFAULT_BACKGROUND_SCHEDULE;
  let earliest: Date | null = null;
  for (const build of work.tagBuilds) {
    const due = new Date(Math.max(now.getTime(), build.availableAt?.getTime() ?? now.getTime()));
    const next = nextBackgroundTime(scheduleFor(build), due);
    if (next && next.getTime() === now.getTime()) return next;
    if (next && (!earliest || next < earliest)) earliest = next;
  }
  for (const job of work.mediaCandidates) {
    if (job.kind === 'GENERATE_EMBEDDING' && !work.embeddingReady) continue;
    if (job.processorVersion === VIDEO_PLAYBACK_PROCESSOR_VERSION && !work.runVideoTranscoding)
      continue;
    const lane =
      job.processorVersion === PHOTO_SOURCE_DETAILS_PROCESSOR_VERSION ? 'BACKGROUND' : job.lane;
    if (lane === 'BACKGROUND' && !work.runBackgroundProcessing) continue;
    const next = nextEligibleWakeAt({ ...job, lane }, scheduleFor(job), now);
    if (next && next.getTime() === now.getTime()) return next;
    if (next && (!earliest || next < earliest)) earliest = next;
  }
  return earliest;
}

export function nextEligibleWakeAt(
  candidate: PendingWakeCandidate,
  settings: BackgroundSchedule,
  now = new Date(),
): Date | null {
  const dueAt = new Date(Math.max(candidate.availableAt.getTime(), now.getTime()));
  if (candidate.kind === 'GENERATE_AI_TAGS') return null;
  if (candidate.lane !== 'BACKGROUND') return dueAt;
  return nextBackgroundTime(settings, dueAt);
}

export class JobWakeScheduler {
  private timer: NodeJS.Timeout | null = null;
  private generation = 0;
  private running = false;
  private rerunRequested = false;
  private stopped = false;

  constructor(
    private readonly run: () => Promise<void>,
    private readonly reportError: (error: unknown) => void,
    private readonly now: () => number = Date.now,
  ) {}

  wakeNow(): void {
    if (this.stopped) return;
    this.generation++;
    this.clearTimer();
    if (this.running) {
      this.rerunRequested = true;
      return;
    }
    this.running = true;
    void this.run()
      .catch(this.reportError)
      .finally(() => {
        this.running = false;
        if (this.rerunRequested && !this.stopped) {
          this.rerunRequested = false;
          this.wakeNow();
        } else if (!this.stopped && !this.timer) {
          this.scheduleAt(null);
        }
      });
  }

  /** A fill reserves a slot before its first await. Wait for discovery only,
   * without blocking notifications or the fallback while a claim is slow. */
  scheduleAfterClaims(
    claims: readonly Promise<void>[],
    idle: () => boolean,
    nextWake: (now: Date) => Promise<Date | null>,
  ): void {
    const generation = this.generation;
    const current = () => !this.stopped && generation === this.generation && idle();
    void Promise.all(claims)
      .then(async () => {
        if (!current()) return;
        const now = new Date(this.now());
        const due = await nextWake(now);
        // Already-due rows that could not be claimed must not trigger a spin.
        if (due && due > now && due.getTime() - now.getTime() < FALLBACK_POLL_MS && current())
          this.scheduleAt(due);
      })
      .catch(this.reportError);
  }

  scheduleAt(date: Date | null): void {
    if (this.stopped) return;
    this.clearTimer();
    const delay = date
      ? Math.max(0, Math.min(FALLBACK_POLL_MS, date.getTime() - this.now()))
      : FALLBACK_POLL_MS;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.wakeNow();
    }, delay);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    this.rerunRequested = false;
    this.clearTimer();
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

export class PostgresWakeListener {
  private client: Client | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stopped = true;
  private reconnectAttempt = 0;

  constructor(
    private readonly databaseUrl: string,
    private readonly onWake: (payload?: string) => void,
    private readonly reportError: (error: unknown) => void,
    private readonly onObjectDeletion?: () => void,
    private readonly onWorkspaceChange?: (event: WorkspaceChangeEvent) => void,
  ) {}

  async start(): Promise<void> {
    this.stopped = false;
    await this.connect();
    // A successful LISTEN already wakes the queue. Start fallback polling on failure.
    if (!this.client && !this.stopped) this.onWake();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const client = this.client;
    this.client = null;
    if (client) await client.end().catch(() => undefined);
  }

  private async connect(): Promise<void> {
    if (this.stopped || this.client) return;
    const client = new Client({ connectionString: postgresConnectionString(this.databaseUrl) });
    this.client = client;
    const reconnect = (error?: unknown) => {
      if (error) this.reportError(error);
      if (this.client !== client) return;
      this.client = null;
      if (!this.stopped) this.scheduleReconnect();
    };
    client.on('error', reconnect);
    client.on('end', () => reconnect());
    client.on('notification', (message: Notification) => {
      if (message.channel === WORKER_WAKEUP_CHANNEL) this.onWake(message.payload);
      else if (message.channel === OBJECT_DELETION_WAKEUP_CHANNEL) this.onObjectDeletion?.();
      else if (message.channel === WORKSPACE_CHANGE_CHANNEL) {
        const event = parseWorkspaceChange(message.payload ?? '');
        if (event) this.onWorkspaceChange?.(event);
      }
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${WORKER_WAKEUP_CHANNEL}`);
      if (this.onObjectDeletion) await client.query(`LISTEN ${OBJECT_DELETION_WAKEUP_CHANNEL}`);
      if (this.onWorkspaceChange) await client.query(`LISTEN ${WORKSPACE_CHANGE_CHANNEL}`);
      this.reconnectAttempt = 0;
      this.onWake();
    } catch (error) {
      reconnect(error);
      await client.end().catch(() => undefined);
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.stopped) return;
    const delay = Math.min(30_000, 1_000 * 2 ** Math.min(this.reconnectAttempt, 5));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
    this.reconnectTimer.unref();
  }
}

function postgresConnectionString(value: string): string {
  const parsed = new URL(value);
  parsed.searchParams.delete('schema');
  return parsed.toString();
}

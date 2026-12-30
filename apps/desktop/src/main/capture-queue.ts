import { createReadStream, createWriteStream } from 'node:fs';
import { open, lstat, mkdir, readFile, readdir, rename, stat, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { CAMERA_MAX_IMAGE_BYTES, CAMERA_MAX_VIDEO_BYTES } from '@sekereagle/library-core';
import type { AuthenticatedIdentity } from './authenticated-owner';
import { canDeliverCapture, type CaptureDelivery } from './capture-delivery';
import { completeRecordingBytes } from './recording-recovery';
import {
  sameAccount,
  uploadCapture,
  validSession,
  type CaptureCredentials,
  type CaptureUpload,
} from './capture-upload';

interface Job extends CaptureUpload, CaptureDelivery {
  id: string;
  assetId?: string;
  acknowledged?: boolean;
  state?: 'writing' | 'ready';
}
type CaptureMime = Job['mimeType'];
type LocalIdentity = AuthenticatedIdentity | CaptureCredentials;
const unassigned = (job: Job) => !job.identity && !job.pending?.cookieFingerprint;
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const extension = { 'image/png': 'png', 'video/mp4': 'mp4' } as const;

export class CaptureQueue {
  private active: Promise<void> | null = null;
  private wake: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private requested = false;
  private index: Promise<Map<string, Job>> | undefined;
  private readonly published = new Map<string, string>();
  private readonly changing = new Set<string>();
  private readonly notified = new Set<string>();
  private readonly writing = new Set<string>();
  private readonly uploading = new Set<CaptureMime>();
  private readonly retries = new Map<string, { at: number; pendingDelay: number }>();

  constructor(
    readonly directory: string,
    private readonly credentials: () => Promise<CaptureCredentials | null>,
    private readonly notify: (event: 'local' | 'retry') => void,
    private readonly changed: () => void = () => {},
  ) {}

  async create(delivery: CaptureDelivery, mimeType: CaptureMime) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    const job: Job = {
      ...delivery,
      id,
      mimeType,
      state: 'writing',
      originalName: `${mimeType === 'image/png' ? 'Screenshot' : 'Recording'} ${new Date().toISOString().slice(0, 23).replace(/:/g, '-')}-${id.slice(0, 8)}.${extension[mimeType]}`,
    };
    const filename = this.filename(job);
    const partial = filename + '.partial';
    this.writing.add(id);
    const handle = await (async () => {
      try {
        await this.write(job);
        return await open(partial, 'wx', 0o600);
      } catch (error) {
        this.writing.delete(id);
        await unlink(this.journal(id)).catch(() => undefined);
        throw error;
      }
    })();
    const hash = createHash('sha256');
    let bytes = 0;
    let closed = false;
    const close = async () => {
      if (!closed) {
        closed = true;
        await handle.close();
      }
    };
    return {
      append: async (chunk: Buffer) => {
        const max = mimeType === 'image/png' ? CAMERA_MAX_IMAGE_BYTES : CAMERA_MAX_VIDEO_BYTES;
        if (bytes + chunk.length > max)
          throw new Error('已达到图库支持的文件大小；已写入的内容保留在本机。');
        await handle.writeFile(chunk);
        hash.update(chunk);
        bytes += chunk.length;
      },
      finish: async () => {
        if (!bytes) throw new Error('没有可保存的截录屏。');
        await handle.sync();
        await close();
        job.contentSha256 = hash.digest('hex');
        job.state = 'ready';
        await this.write(job);
        await rename(partial, filename);
        this.writing.delete(id);
        (await this.localIndex()).set(id, job);
        this.changed();
        if (!job.identity && !job.pending?.cookieFingerprint) this.notify('local');
        this.kick();
      },
      abort: async () => {
        await close();
        this.writing.delete(id);
        if (!bytes) {
          await unlink(partial).catch(() => undefined);
          await unlink(this.journal(id)).catch(() => undefined);
        }
      },
    };
  }

  kick() {
    if (this.closed) return;
    if (this.active) {
      this.requested = true;
      return;
    }
    clearTimeout(this.wake);
    this.active = this.drain()
      .catch(() => this.schedule(Date.now() + 30_000))
      .then(() => {
        this.active = null;
        if (this.requested) {
          this.requested = false;
          this.kick();
        }
      });
  }

  stop() {
    this.closed = true;
    clearTimeout(this.wake);
  }

  private schedule(earliest: number) {
    if (Number.isFinite(earliest) && !this.closed) {
      this.wake = setTimeout(() => this.kick(), Math.max(0, earliest - Date.now()));
    }
  }

  private filename(job: Job) {
    return path.join(this.directory, `${job.id}.${extension[job.mimeType]}`);
  }
  private journal(id: string) {
    return path.join(this.directory, `${id}.json`);
  }
  private async write(job: Job) {
    const journal = this.journal(job.id);
    const temporary = await open(journal + '.new', 'w', 0o600);
    try {
      await temporary.writeFile(JSON.stringify(job));
      await temporary.sync();
    } finally {
      await temporary.close();
    }
    await rename(journal + '.new', journal);
  }

  private async recover(job: Job, partial: string) {
    const filename = this.filename(job);
    if (job.state !== 'writing') {
      await rename(partial, filename);
      return;
    }
    if (job.mimeType !== 'video/mp4') return;
    const complete = await completeRecordingBytes(partial);
    if (!complete) return;
    if ((await stat(partial)).size === complete) {
      await rename(partial, filename);
      return;
    }
    // Keep the original interrupted file when the playable prefix ends early.
    const recovered = filename + '.recovering';
    await pipeline(
      createReadStream(partial, { end: complete - 1 }),
      createWriteStream(recovered, { mode: 0o600 }),
    );
    const handle = await open(recovered, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(recovered, filename);
  }

  async listLocal(auth: LocalIdentity | null, includeUnassigned = false) {
    const jobs = [...(await this.localIndex()).values()];
    return jobs
      .filter((job) => this.canRead(job, auth, includeUnassigned))
      .sort((a, b) =>
        (a.originalName.split(' ')[1] ?? '').localeCompare(b.originalName.split(' ')[1] ?? ''),
      )
      .reverse()
      .map((job) => ({
        id: job.id,
        name: job.originalName,
        mimeType: job.mimeType,
        assetId: job.assetId ?? null,
        acknowledged: job.acknowledged === true,
        localOnly: unassigned(job),
        failed: this.notified.has(job.id),
      }));
  }

  async localSource(auth: LocalIdentity | null, id: unknown, includeUnassigned = false) {
    if (typeof id !== 'string') return null;
    const index = await this.localIndex();
    const job = index.get(id);
    if (!job || !this.canRead(job, auth, includeUnassigned)) return null;
    const filename = this.filename(job);
    const info = await lstat(filename).catch(() => null);
    if (!info?.isFile()) return null;
    return {
      filename,
      name: job.originalName,
      mimeType: job.mimeType,
      size: info.size,
      canStillRead: (current: LocalIdentity | null) => {
        const latest = index.get(id);
        return !!latest && this.canRead(latest, current, includeUnassigned);
      },
    };
  }

  /** Only upload receipts, never renderer claims or filenames, bind a library asset to a capture. */
  async publishedSources(identity: AuthenticatedIdentity, assetIds: readonly string[]) {
    const index = await this.localIndex();
    const sources = new Map<
      string,
      { filename: string; name: string; mimeType: CaptureMime; isCurrent: () => boolean }
    >();
    for (const assetId of assetIds) {
      const id = this.published.get(assetId);
      const job = id && index.get(id);
      if (!job || job.assetId !== assetId || !this.canRead(job, identity)) continue;
      sources.set(assetId, {
        filename: this.filename(job),
        name: job.originalName,
        mimeType: job.mimeType,
        isCurrent: () => this.published.get(assetId) === job.id && index.has(job.id),
      });
    }
    return sources;
  }

  async acknowledgePublished(
    auth: LocalIdentity,
    receipts: readonly { id: string; assetId: string }[],
  ) {
    const index = await this.localIndex();
    for (const { id, assetId } of receipts) {
      const job = index.get(id);
      if (
        !job ||
        !job.assetId ||
        job.assetId !== assetId ||
        job.acknowledged ||
        this.changing.has(id) ||
        !this.canRead(job, auth)
      )
        continue;
      this.changing.add(id);
      try {
        await this.update({ ...job, acknowledged: true });
      } finally {
        this.changing.delete(id);
      }
    }
  }

  async removeLocalCopy(auth: LocalIdentity | null, id: unknown, includeUnassigned = false) {
    if (typeof id !== 'string' || this.changing.has(id)) return false;
    const index = await this.localIndex();
    const job = index.get(id);
    if (!job || (!job.assetId && !unassigned(job)) || !this.canRead(job, auth, includeUnassigned))
      return false;
    this.changing.add(id);
    try {
      await unlink(this.filename(job)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      index.delete(id);
      if (job.assetId && this.published.get(job.assetId) === id) this.published.delete(job.assetId);
      this.changed();
      await unlink(this.journal(id)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      return true;
    } finally {
      this.changing.delete(id);
    }
  }

  private canRead(job: Job, auth: LocalIdentity | null, includeUnassigned = false) {
    if (includeUnassigned && unassigned(job)) return true;
    if (!auth) return false;
    const identity = 'identity' in auth ? auth.identity : auth;
    return job.identity
      ? sameAccount(job.identity, identity)
      : 'identity' in auth && canDeliverCapture(job, auth);
  }

  private localIndex() {
    return (this.index ??= this.scanJobs()
      .then((jobs) => {
        for (const job of jobs.values()) {
          if (job.assetId) this.published.set(job.assetId, job.id);
        }
        return jobs;
      })
      .catch((error: unknown) => {
        this.index = undefined;
        throw error;
      }));
  }

  private async update(job: Job, notify = true) {
    await this.write(job);
    (await this.localIndex()).set(job.id, job);
    if (job.assetId) this.published.set(job.assetId, job.id);
    if (notify) this.changed();
  }

  private async readJob(id: unknown) {
    if (typeof id !== 'string' || !idPattern.test(id) || this.writing.has(id)) return null;
    const value = await readFile(this.journal(id), 'utf8')
      .then((data) => JSON.parse(data) as Job)
      .catch(() => null);
    return value?.id === id &&
      typeof value.originalName === 'string' &&
      value.originalName === path.basename(value.originalName) &&
      Object.hasOwn(extension, value.mimeType) &&
      (!value.session || validSession(value.session))
      ? value
      : null;
  }

  private async scanJobs() {
    const files = await readdir(this.directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const available = new Set(files);
    const jobs = new Map<string, Job>();
    for (const filename of files) {
      const id = filename.replace(/\.json$/, '');
      if (!filename.endsWith('.json')) continue;
      const value = await this.readJob(id);
      if (!value) continue;
      const media = path.basename(this.filename(value));
      if (available.has(media)) jobs.set(id, value);
      else if (available.has(media + '.partial')) {
        await this.recover(value, this.filename(value) + '.partial').catch(() => undefined);
        if (
          await stat(this.filename(value)).then(
            () => true,
            () => false,
          )
        )
          jobs.set(id, value);
      }
    }
    return jobs;
  }

  private async drain() {
    const jobs = [...(await this.localIndex()).values()].filter(
      (job) => !job.assetId && !unassigned(job) && !this.uploading.has(job.mimeType),
    );
    if (!jobs.length || this.closed) return;
    const now = Date.now();
    const due = jobs.filter((job) => (this.retries.get(job.id)?.at ?? 0) <= now);
    const nextRetry = jobs.reduce((earliest, job) => {
      const time = this.retries.get(job.id)?.at ?? 0;
      return time > now ? Math.min(earliest, time) : earliest;
    }, Number.POSITIVE_INFINITY);
    this.schedule(nextRetry);
    if (!due.length) return;
    const auth = await this.credentials().catch(() => null);
    if (!auth) {
      clearTimeout(this.wake);
      this.schedule(now + 60_000);
      return;
    }
    for (const job of due) {
      if (this.closed) break;
      if (this.uploading.has(job.mimeType) || !canDeliverCapture(job, auth)) continue;
      this.uploading.add(job.mimeType);
      void this.deliver(job, auth).finally(() => {
        this.uploading.delete(job.mimeType);
        this.kick();
      });
    }
  }

  private async deliver(source: Job, auth: CaptureCredentials) {
    const job = { ...source };
    try {
      if (!job.identity) {
        job.identity = auth.identity;
        delete job.pending;
        await this.update({ ...job });
      }
      const result = await uploadCapture(this.filename(job), job, auth, async (session) => {
        job.session = session;
        await this.update({ ...job }, false);
      });
      if (result !== 'pending') {
        job.assetId = result.assetId;
        this.notified.delete(job.id);
        this.retries.delete(job.id);
        await this.update(job);
      } else {
        // Confirm quick captures promptly, then back off while long recordings finalize.
        const previous = this.retries.get(job.id)?.pendingDelay ?? 0;
        const pendingDelay = previous ? Math.min(previous * 2, 15_000) : 1_000;
        this.retries.set(job.id, { at: Date.now() + pendingDelay, pendingDelay });
      }
    } catch {
      this.retries.set(job.id, { at: Date.now() + 60_000, pendingDelay: 0 });
      if (!this.notified.has(job.id)) {
        this.notified.add(job.id);
        this.notify('retry');
        this.changed();
      }
    }
  }
}

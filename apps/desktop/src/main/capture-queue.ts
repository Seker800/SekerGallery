import { open, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CAMERA_MAX_IMAGE_BYTES, CAMERA_MAX_VIDEO_BYTES } from '@sekereagle/library-core';
import type { AuthenticatedIdentity } from './authenticated-owner';
import {
  sameAccount,
  uploadCapture,
  validSession,
  type CaptureCredentials,
  type CaptureUpload,
  type UploadSession,
} from './capture-upload';

interface Job extends CaptureUpload {
  identity: AuthenticatedIdentity;
  id: string;
}
const idPattern = /^[a-f0-9-]{36}$/;
const extension = { 'image/png': 'png', 'video/mp4': 'mp4' } as const;

export class CaptureQueue {
  private active: Promise<void> | null = null;
  private wake: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private requested = false;
  private notified = new Set<string>();

  constructor(
    readonly directory: string,
    private readonly credentials: () => Promise<CaptureCredentials | null>,
    private readonly notify: (event: 'stored' | 'uploaded' | 'retry') => void,
  ) {}

  async create(identity: AuthenticatedIdentity, mimeType: Job['mimeType']) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    const job: Job = {
      identity,
      id,
      mimeType,
      originalName: `${mimeType === 'image/png' ? 'Screenshot' : 'Recording'} ${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.${extension[mimeType]}`,
    };
    const filename = this.filename(job);
    const partial = filename + '.partial';
    const handle = await open(partial, 'wx', 0o600);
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
        bytes += chunk.length;
      },
      finish: async () => {
        if (!bytes) throw new Error('没有可保存的截录屏。');
        await handle.sync();
        await close();
        // The journal is durable before publication. Drain ignores unfinished media.
        await this.write(job);
        await rename(partial, filename);
        this.notify('stored');
        this.kick();
      },
      abort: async () => {
        await close();
        if (!bytes) await unlink(partial).catch(() => undefined);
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
      .catch(() => true)
      .then((pending) => {
        this.active = null;
        if (this.requested) {
          this.requested = false;
          this.kick();
          return;
        }
        if (pending && !this.closed) this.wake = setTimeout(() => this.kick(), 15_000);
      });
  }

  stop() {
    this.closed = true;
    clearTimeout(this.wake);
  }

  private filename(job: Job) {
    return path.join(this.directory, `${job.id}.${extension[job.mimeType]}`);
  }
  private journal(id: string) {
    return path.join(this.directory, `${id}.json`);
  }
  private async write(job: Job) {
    const journal = this.journal(job.id);
    await writeFile(journal + '.new', JSON.stringify(job), { mode: 0o600 });
    await rename(journal + '.new', journal);
  }
  private async jobs() {
    const files: string[] = await readdir(this.directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const available = new Set(files);
    const jobs: Job[] = [];
    for (const filename of files) {
      const id = filename.replace(/\.json$/, '');
      if (!filename.endsWith('.json') || !idPattern.test(id)) continue;
      const value: Job | null = await readFile(this.journal(id), 'utf8')
        .then(
          (data) => JSON.parse(data) as Job,
          () => null,
        )
        .catch(() => null);
      if (
        value?.id === id &&
        value.identity &&
        typeof value.originalName === 'string' &&
        Object.hasOwn(extension, value.mimeType) &&
        available.has(path.basename(this.filename(value))) &&
        (!value.session || validSession(value.session))
      )
        jobs.push(value);
    }
    return jobs;
  }
  private async drain() {
    const jobs = await this.jobs();
    if (!jobs.length || this.closed) return false;
    let pending = false;
    for (const job of jobs) {
      if (this.closed) break;
      const auth = await this.credentials().catch(() => null);
      if (!auth || !sameAccount(auth.identity, job.identity)) {
        pending = true;
        continue;
      }
      try {
        const result = await uploadCapture(
          this.filename(job),
          job,
          auth,
          async (session?: UploadSession) => {
            job.session = session;
            await this.write(job);
          },
        );
        if (result === 'completed') {
          await unlink(this.filename(job));
          await unlink(this.journal(job.id));
          this.notified.delete(job.id);
          this.notify('uploaded');
        } else pending = true;
      } catch {
        pending = true;
        if (!this.notified.has(job.id)) {
          this.notified.add(job.id);
          this.notify('retry');
        }
      }
    }
    return pending;
  }
}

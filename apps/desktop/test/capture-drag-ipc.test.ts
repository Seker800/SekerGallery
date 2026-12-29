import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BrowserWindow, NativeImage } from 'electron';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthenticatedOwner } from '../src/main/authenticated-owner';
import { CaptureQueue } from '../src/main/capture-queue';
import { registerCaptureWorkspace } from '../src/main/capture-workspace-ipc';
import { DesktopContext } from '../src/main/desktop-context';
import { registerOriginalDragIpc } from '../src/main/ipc/original-drag-ipc';
import { MediaSnapshotAuthorization } from '../src/main/media-snapshot-authorization';
import { OriginalDragExporter } from '../src/main/original-drag-export';

const { handlers, getFileIcon } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  getFileIcon: vi.fn(async () => ({})),
}));

vi.mock('electron', () => ({
  ipcMain: { handle: handlers.set.bind(handlers), on: handlers.set.bind(handlers) },
  app: { getFileIcon },
  dialog: {},
}));

const identity = { ownerId: 'user', deploymentId: 'a'.repeat(64) };
const assetId = randomUUID();
const item = {
  id: assetId,
  libraryMode: 'TEMPORARY',
  isPrivate: false,
  deletedAt: null,
  mediaRevision: 1,
  mimeType: 'image/png',
  byteSize: 5,
  renditions: [],
};
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  handlers.clear();
  vi.clearAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), 'drag-'));
  const id = randomUUID();
  await writeFile(
    path.join(root, id + '.json'),
    JSON.stringify({
      id,
      assetId,
      identity,
      mimeType: item.mimeType,
      originalName: 'capture.png',
    }),
  );
  await writeFile(path.join(root, id + '.png'), 'local');
  const ctx = new DesktopContext('http://localhost');
  const sender = {
    startDrag: vi.fn<(options: { file: string }) => void>(),
    send: vi.fn(),
    isDestroyed: () => false,
  };
  const event = { sender, senderFrame: { url: ctx.serverUrl } };
  ctx.mainWindow = { webContents: sender } as unknown as BrowserWindow;
  const snapshot = new MediaSnapshotAuthorization({
    authenticatedOwner: async () => identity,
    fetch: async () => Response.json({ items: [item] }),
  });
  ctx.librarySnapshot = snapshot;
  await snapshot.read('/api/temporary/assets');
  const queue = new CaptureQueue(
    root,
    async () => null,
    () => {},
  );
  const authorize = vi.fn(async () => identity);
  const icon = {} as NativeImage;
  const { captureDrag } = registerCaptureWorkspace(ctx, queue, authorize, () => null, icon);
  const fetchOwner = vi.fn(async () =>
    Response.json({
      user: { id: identity.ownerId },
      desktopCache: { deploymentId: identity.deploymentId },
    }),
  );
  const fetchOriginal = vi.fn(async () => new Response('server'));
  const exporter = new OriginalDragExporter({
    rootPath: path.join(root, 'exports'),
    fetchOriginal,
  });
  const clear = registerOriginalDragIpc(
    ctx,
    new AuthenticatedOwner(fetchOwner),
    exporter,
    captureDrag,
  );
  cleanups.push(async () => {
    clear();
    queue.stop();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const prepare = (assetIds = [assetId]) =>
    handlers.get('desktop:prepare-library-asset-drag')!(event, {
      assetIds,
      libraryMode: 'TEMPORARY',
    }) as Promise<{ token: string }>;
  const start = (token: string) => handlers.get('desktop:start-prepared-asset-drag')!(event, token);
  const cancel = () => handlers.get('desktop:cancel-asset-drag-preparation')!(event);
  return { snapshot, authorize, fetchOwner, fetchOriginal, prepare, start, cancel, sender };
}

it('serves the existing library IPC offline, and rechecks the snapshot at native handoff', async () => {
  const { prepare, start, fetchOriginal, fetchOwner, sender, snapshot } = await setup();
  start((await prepare()).token);
  expect(sender.startDrag).toHaveBeenCalledOnce();
  expect(await readFile(sender.startDrag.mock.calls[0]![0].file, 'utf8')).toBe('local');
  expect(fetchOriginal).not.toHaveBeenCalled();
  expect(fetchOwner).not.toHaveBeenCalled();
  expect(getFileIcon).not.toHaveBeenCalled();
  const stale = await prepare();
  snapshot.reset();
  start(stale.token);
  expect(sender.startDrag).toHaveBeenCalledOnce();
  start((await prepare()).token);
  expect(fetchOriginal).toHaveBeenCalledOnce();
  expect(await readFile(sender.startDrag.mock.calls[1]![0].file, 'utf8')).toBe('server');
});

it('rejects an account switch while staging a local capture', async () => {
  const { authorize, prepare, sender } = await setup();
  authorize
    .mockResolvedValueOnce(identity)
    .mockResolvedValueOnce({ ...identity, ownerId: 'other' });
  await expect(prepare()).rejects.toThrow('切换');
  expect(sender.startDrag).not.toHaveBeenCalled();
});

it('lets a quick retry start while the cancelled gesture is still unwinding', async () => {
  const { authorize, prepare, start, cancel, sender } = await setup();
  let resume!: (value: typeof identity) => void;
  authorize.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resume = resolve;
      }),
  );
  const first = prepare();
  cancel();
  const retry = prepare();
  resume(identity);
  await expect(first).rejects.toThrow('取消');
  start((await retry).token);
  expect(sender.startDrag).toHaveBeenCalledOnce();
});

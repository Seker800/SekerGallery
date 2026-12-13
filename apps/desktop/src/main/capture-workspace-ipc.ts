import { randomUUID } from 'node:crypto';
import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import { copyFile, link, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { AuthenticatedIdentity } from './authenticated-owner';
import { captureMediaResponse } from './capture-media-response';
import type { CaptureQueue } from './capture-queue';
import type { CaptureCredentials } from './capture-upload';
import type { DesktopContext } from './desktop-context';
import { isAllowedAppNavigation, isAllowedMediaOrigin } from './navigation-policy';
import { ORIGINAL_DRAG_EXPORT_TTL_MS } from './original-drag-export';

type LocalIdentity = AuthenticatedIdentity | CaptureCredentials;

function expireDragFolder(folder: string, delay: number) {
  const cleanup = () => rm(folder, { recursive: true, force: true }).catch(() => undefined);
  if (delay <= 0) void cleanup();
  else setTimeout(() => void cleanup(), delay).unref();
}

async function cleanInterruptedDrags(directory: string) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\.drag-[a-zA-Z0-9]{6}$/.test(entry.name)) continue;
    const folder = path.join(directory, entry.name);
    const info = await stat(folder).catch(() => null);
    if (info) expireDragFolder(folder, info.mtimeMs + ORIGINAL_DRAG_EXPORT_TTL_MS - Date.now());
  }
}

export function registerCaptureWorkspace(
  ctx: DesktopContext,
  queue: CaptureQueue,
  authorize: () => Promise<LocalIdentity | null>,
  localWindow: () => BrowserWindow | null,
) {
  void cleanInterruptedDrags(queue.directory).catch(() => undefined);
  const localMediaToken = randomUUID();
  const isLocalWindow = (sender: Electron.WebContents, url: string | undefined) =>
    sender === localWindow()?.webContents && url === 'sekereagle-app://connection/captures';
  const authorizeSender = async (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => {
    const assertSender = () => {
      if (!isLocalWindow(event.sender, event.senderFrame?.url)) ctx.assertTrustedIpcSender(event);
    };
    assertSender();
    const server = ctx.serverUrl;
    const auth = await authorize();
    assertSender();
    return server === ctx.serverUrl ? auth : null;
  };

  ipcMain.handle('desktop:list-local-captures', async (event) => {
    const auth = await authorizeSender(event);
    const standalone = isLocalWindow(event.sender, event.senderFrame?.url);
    const items = await queue.listLocal(auth, standalone);
    return standalone
      ? items.map((item) => ({
          ...item,
          mediaUrl: `sekereagle-media://capture/${item.id}?local=${localMediaToken}`,
        }))
      : items;
  });
  ipcMain.handle('desktop:acknowledge-published-captures', async (event, input: unknown) => {
    ctx.assertTrustedIpcSender(event);
    const auth = await authorizeSender(event);
    if (!auth || !Array.isArray(input)) return;
    const receipts = input.filter(
      (item: unknown): item is { id: string; assetId: string } =>
        !!item &&
        typeof item === 'object' &&
        'id' in item &&
        typeof item.id === 'string' &&
        'assetId' in item &&
        typeof item.assetId === 'string',
    );
    await queue.acknowledgePublished(auth, receipts);
  });
  ipcMain.handle('desktop:remove-local-capture-copy', async (event, id: unknown) => {
    const window = localWindow();
    if (!window || !isLocalWindow(event.sender, event.senderFrame?.url)) return false;
    const auth = await authorizeSender(event);
    const item = (await queue.listLocal(auth, true)).find((entry) => entry.id === id);
    if (!item || (!item.assetId && !item.localOnly)) return false;
    const english = ctx.desktopLocale === 'en-US';
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning',
      message: english ? 'Remove this file from this computer?' : '从这台电脑移除此文件？',
      detail: item.localOnly
        ? english
          ? 'This file has never been synced.'
          : '这份文件从未同步，移除后无法从图库恢复。'
        : english
          ? 'You will need a server copy to use it again.'
          : '下次使用时，需要从图库重新取得文件。',
      buttons: english ? ['Cancel', 'Remove local file'] : ['取消', '移除本机文件'],
      defaultId: 0,
      cancelId: 0,
    });
    if (response !== 1 || !isLocalWindow(event.sender, event.senderFrame?.url)) return false;
    return queue.removeLocalCopy(await authorizeSender(event), id, true);
  });
  ipcMain.on('desktop:drag-local-capture', (event, id: unknown) => {
    void (async () => {
      const auth = await authorizeSender(event);
      const standalone = isLocalWindow(event.sender, event.senderFrame?.url);
      const source = await queue.localSource(auth, id, standalone);
      if (!source) return;
      // Keep the named drag source alive if the user later removes their local copy.
      const folder = await mkdtemp(path.join(queue.directory, '.drag-'));
      const cleanup = () => rm(folder, { recursive: true, force: true }).catch(() => undefined);
      try {
        const filename = path.join(folder, source.name);
        await link(source.filename, filename).catch(async (error: NodeJS.ErrnoException) => {
          if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EXDEV'].includes(error.code ?? '')) throw error;
          await copyFile(source.filename, filename);
        });
        const icon = await app.getFileIcon(filename);
        const current = await authorizeSender(event);
        if (await queue.localSource(current, id, standalone)) {
          event.sender.startDrag({ file: filename, icon });
          expireDragFolder(folder, ORIGINAL_DRAG_EXPORT_TTL_MS);
          return;
        }
      } catch {
        // The file may have been removed while starting the drag.
      }
      await cleanup();
    })().catch(() => undefined);
  });

  return async (request: Request) => {
    const server = ctx.serverUrl;
    const remote = ctx.mainWindow?.webContents.getURL();
    const origin = request.headers.get('origin');
    const url = new URL(request.url);
    const standalone =
      localWindow()?.webContents.getURL() === 'sekereagle-app://connection/captures' &&
      url.search === `?local=${localMediaToken}` &&
      (origin === null || origin === 'sekereagle-app://connection');
    const gallery =
      !url.search &&
      remote &&
      isAllowedAppNavigation(server, remote) &&
      isAllowedMediaOrigin(server, origin);
    if (!standalone && !gallery) return new Response(null, { status: 403 });
    if (url.hash || url.username || url.password || url.port)
      return new Response(null, { status: 404 });
    const auth = await authorize();
    const source = await queue.localSource(auth, url.pathname.slice(1), standalone);

    return source && server === ctx.serverUrl
      ? captureMediaResponse(request, source)
      : new Response(null, { status: 404 });
  };
}

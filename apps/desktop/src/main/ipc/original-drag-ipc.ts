import { randomUUID } from 'node:crypto';
import {
  app,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type NativeImage,
} from 'electron';
import type { AuthenticatedOwner } from '../authenticated-owner';
import type { CaptureDragAccess } from '../capture-workspace-ipc';
import type { DesktopContext } from '../desktop-context';
import { buildNamespaceId } from '../../shared/media-identity';
import {
  ORIGINAL_DRAG_EXPORT_TTL_MS,
  type OriginalDragExporter,
  type PreparedOriginalDrag,
  parseAssetDragInput,
  parsePreparedDragToken,
  parseLibraryDragRequest,
  type OriginalLibraryMode,
} from '../original-drag-export';

export function registerOriginalDragIpc(
  ctx: DesktopContext,
  owner: AuthenticatedOwner,
  exporter: OriginalDragExporter,
  captures?: CaptureDragAccess,
): () => void {
  const preparedDrags = new Map<
    string,
    {
      prepared: PreparedOriginalDrag;
      serverUrl: string;
      icon: NativeImage;
      cleanupTimer: NodeJS.Timeout;
    }
  >();
  let dragPreparationController: AbortController | null = null;
  const removePreparedDrag = (token: string) => {
    const entry = preparedDrags.get(token);
    if (!entry) return;
    preparedDrags.delete(token);
    clearTimeout(entry.cleanupTimer);
    void exporter.remove(entry.prepared).catch(() => undefined);
  };
  const startNativeDrag = (
    event: IpcMainEvent | IpcMainInvokeEvent,
    prepared: PreparedOriginalDrag,
    icon: NativeImage,
  ) => {
    const webContents = event.sender;
    webContents.startDrag({
      file: prepared.files[0],
      files: prepared.files,
      icon,
    });
  };

  const prepareDrag = async (
    event: IpcMainInvokeEvent,
    input: unknown,
    libraryMode: OriginalLibraryMode,
  ) => {
    ctx.assertTrustedIpcSender(event);
    if (dragPreparationController && !dragPreparationController.signal.aborted)
      throw new Error('已有原文件正在准备，请稍候。');
    const preparationController = new AbortController();
    dragPreparationController = preparationController;
    const dragServerUrl = ctx.serverUrl;
    let prepared: PreparedOriginalDrag | null = null;
    let preparedToken: string | null = null;
    try {
      const assetIds = parseAssetDragInput(input);
      const local = libraryMode === 'TEMPORARY' ? captures : undefined;
      const localIdentity = await local?.identity();
      const originals =
        local && localIdentity ? await local.originals(localIdentity, assetIds) : undefined;
      const identity = originals?.size ? localIdentity : await owner.get();
      if (!identity) throw new Error('需要重新登录。');
      preparationController.signal.throwIfAborted();
      const namespaceId = buildNamespaceId(identity.ownerId, identity.deploymentId);
      prepared = await exporter.prepare(
        namespaceId,
        assetIds,
        preparationController.signal,
        (progress) => {
          if (dragPreparationController === preparationController && !event.sender.isDestroyed()) {
            event.sender.send('desktop:asset-drag-preparation-progress', progress);
          }
        },
        libraryMode,
        originals,
      );
      preparationController.signal.throwIfAborted();
      const localOnly = prepared.allLocal && local;
      const icon = localOnly
        ? localOnly.icon
        : await app.getFileIcon(prepared.files[0], { size: 'normal' });
      const currentIdentity = localOnly ? await localOnly.identity() : await owner.get();
      preparationController.signal.throwIfAborted();
      if (
        dragServerUrl !== ctx.serverUrl ||
        !currentIdentity ||
        currentIdentity.ownerId !== identity.ownerId ||
        currentIdentity.deploymentId !== identity.deploymentId
      ) {
        throw new Error('账号或服务器已切换，请重新拖动素材。');
      }
      if (!prepared.isCurrent()) throw new Error('本机原件或图库记录已变化，请重新拖动。');
      ctx.assertTrustedIpcSender(event);
      while (preparedDrags.size >= 8) removePreparedDrag(preparedDrags.keys().next().value!);
      const token = randomUUID();
      preparedToken = token;
      const cleanupTimer = setTimeout(() => removePreparedDrag(token), ORIGINAL_DRAG_EXPORT_TTL_MS);
      cleanupTimer.unref();
      preparedDrags.set(token, { prepared, serverUrl: dragServerUrl, icon, cleanupTimer });
      return { token };
    } catch (error) {
      if (preparedToken) removePreparedDrag(preparedToken);
      else if (prepared) await exporter.remove(prepared);
      throw error;
    } finally {
      if (dragPreparationController === preparationController) dragPreparationController = null;
    }
  };
  ipcMain.handle('desktop:prepare-asset-drag', (event, input: unknown) =>
    prepareDrag(event, input, 'MATERIAL'),
  );
  ipcMain.handle('desktop:prepare-library-asset-drag', (event, input: unknown) => {
    ctx.assertTrustedIpcSender(event);
    const request = parseLibraryDragRequest(input);
    return prepareDrag(event, request.assetIds, request.libraryMode);
  });

  ipcMain.on('desktop:cancel-asset-drag-preparation', (event) => {
    try {
      ctx.assertTrustedIpcSender(event);
      dragPreparationController?.abort(new Error('原文件拖拽已取消。'));
    } catch {
      return;
    }
  });

  ipcMain.on('desktop:discard-prepared-asset-drag', (event, input: unknown) => {
    try {
      ctx.assertTrustedIpcSender(event);
      removePreparedDrag(parsePreparedDragToken(input));
    } catch {
      return;
    }
  });

  ipcMain.on('desktop:start-prepared-asset-drag', (event, input: unknown) => {
    try {
      ctx.assertTrustedIpcSender(event);
      const token = parsePreparedDragToken(input);
      const entry = preparedDrags.get(token);
      if (!entry || entry.serverUrl !== ctx.serverUrl || !entry.prepared.isCurrent()) {
        if (entry) removePreparedDrag(token);
        return;
      }
      startNativeDrag(event, entry.prepared, entry.icon);
    } catch {
      return;
    }
  });

  return () => {
    dragPreparationController?.abort(new Error('原文件拖拽已取消。'));
    const entries = [...preparedDrags.values()];
    preparedDrags.clear();
    for (const entry of entries) {
      clearTimeout(entry.cleanupTimer);
      void exporter.remove(entry.prepared).catch(() => undefined);
    }
  };
}

import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { pastedImages, transferFiles } from './library-image-transfer';
import { t } from '../../i18n';
import type { LibraryMode } from '../../lib/library-api-scope';
import { downloadOriginalFiles, saveOriginalFile } from '../../lib/original-file-export';
import type { EagleAssetListItem } from '../../lib/eagle-api';
import type { EagleSelectionGesture } from './eagle-selection';
import { getAssetDragIds, getDesktopAssetDragBridge, isFileDrag } from './eagle-asset-drag';
import { DesktopAssetDragSession, type DesktopAssetDragStatus } from './eagle-asset-drag-session';
import { useLibraryShareCopy } from './useLibraryShareCopy';
import type { getEagleWorkspaceCache, EagleLibraryView } from './eagle-workspace-cache';

interface TransferContextMenu {
  x: number;
  y: number;
}

export function useEagleAssetTransferActions(options: {
  libraryMode: LibraryMode;
  libraryView: EagleLibraryView;
  ownerId: string;
  assets: EagleAssetListItem[];
  selectedAssetIds: string[];
  contextMenuAsset: EagleAssetListItem | null | undefined;
  workspaceCache: ReturnType<typeof getEagleWorkspaceCache>;
  getEagleAsset: (id: string) => Promise<EagleAssetListItem>;
  selectAsset: (assetId: string, gesture: EagleSelectionGesture) => void;
  setAssetContextMenu: (position: TransferContextMenu | null) => void;
  pasteEnabled: boolean;
  importFiles: (files: File[]) => void | Promise<void>;
  dragLocalOriginal?: (assetId: string) => boolean;
}) {
  const {
    libraryMode,
    libraryView,
    ownerId,
    assets,
    selectedAssetIds,
    contextMenuAsset,
    workspaceCache,
    getEagleAsset,
    selectAsset,
    setAssetContextMenu,
    importFiles,
    pasteEnabled,
    dragLocalOriginal,
  } = options;

  const dragDepthRef = useRef(0);
  const importDragActiveRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
  const [originalFileError, setOriginalFileError] = useState<{
    message: string;
    id: number;
  } | null>(null);
  const [assetDragStatus, setAssetDragStatus] = useState<DesktopAssetDragStatus>(null);
  const [isBatchDownloading, setIsBatchDownloading] = useState(false);
  const [assetActionPending, setAssetActionPending] = useState<'copy' | 'save' | null>(null);
  const [assetActionError, setAssetActionError] = useState<string | null>(null);
  const shareCopy = useLibraryShareCopy();

  useEffect(() => {
    setOriginalFileError(null);
    setAssetDragStatus(null);
  }, [ownerId, libraryMode]);

  useEffect(() => {
    if (!originalFileError) return undefined;
    const timer = window.setTimeout(() => setOriginalFileError(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [originalFileError]);

  useEffect(() => {
    // Uploads are created in the active library, never implicitly in private or trash.
    if (!pasteEnabled || libraryView !== 'ACTIVE') return;
    const onPaste = (event: ClipboardEvent) => {
      const images = pastedImages(event);
      if (!images.length) return;
      event.preventDefault();
      void importFiles(images);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [importFiles, libraryView, pasteEnabled]);

  const desktopAssetDragBridge = useMemo(
    () => getDesktopAssetDragBridge(libraryMode),
    [libraryMode],
  );
  const assetDragSession = useMemo(
    () =>
      desktopAssetDragBridge
        ? new DesktopAssetDragSession(
            desktopAssetDragBridge,
            (error) => {
              setAssetDragStatus(null);
              const message = error instanceof Error ? error.message : t('原文件拖出失败。');
              setOriginalFileError((current) => ({
                message,
                id: (current?.id ?? 0) + 1,
              }));
            },
            setAssetDragStatus,
          )
        : null,
    [desktopAssetDragBridge, ownerId],
  );

  useEffect(
    () => () => {
      assetDragSession?.reset();
    },
    [assetDragSession],
  );

  useEffect(() => {
    if (!assetDragSession) return undefined;
    const endPendingGesture = () => {
      if (!assetDragSession.hasNativeDragStarted()) assetDragSession.end('cancelled');
    };
    window.addEventListener('pointerup', endPendingGesture, true);
    window.addEventListener('pointercancel', endPendingGesture, true);
    return () => {
      window.removeEventListener('pointerup', endPendingGesture, true);
      window.removeEventListener('pointercancel', endPendingGesture, true);
    };
  }, [assetDragSession]);

  const getDragAssetIds = (assetId: string) =>
    getAssetDragIds({
      orderedIds: assets.map((asset) => asset.id),
      selectedIds: selectedAssetIds,
      draggedId: assetId,
    });

  const queueOriginalDownloads = async (selected: EagleAssetListItem[]) => {
    const epoch = workspaceCache.downloads.epoch;
    const originals = new Map(selected.map((asset) => [asset.id, asset]));
    for (const asset of selected) {
      const id = asset.livePhotoMotion?.assetId;
      if (id && !originals.has(id)) originals.set(id, await getEagleAsset(id));
    }
    if (epoch !== workspaceCache.downloads.epoch)
      throw new DOMException('Scope revoked', 'AbortError');
    return downloadOriginalFiles([...originals.values()], {
      queueBrowserDownloads: (items) => workspaceCache.downloads.enqueue(items),
    });
  };

  const saveSelectedOriginal = () => {
    if (!contextMenuAsset || assetActionPending) return;
    setAssetActionPending('save');
    setAssetActionError(null);
    const download = contextMenuAsset.livePhotoMotion
      ? queueOriginalDownloads([contextMenuAsset])
      : saveOriginalFile(contextMenuAsset);
    void download.then(
      () => {
        setAssetActionPending(null);
        setAssetContextMenu(null);
      },
      () => {
        setAssetActionPending(null);
        setAssetActionError(
          t('另存原文件失败{{value1}}', {
            value1: t('，请重试。'),
          }),
        );
      },
    );
  };

  const copySelectedImage = () => {
    if (!contextMenuAsset?.mimeType.startsWith('image/')) return;
    const asset = contextMenuAsset;
    setAssetContextMenu(null);
    setAssetActionError(null);
    void shareCopy.copy(asset);
  };

  const handleAssetDragStart = (event: DragEvent<HTMLButtonElement>, assetId: string) => {
    event.preventDefault();
    if (!assetDragSession || libraryView === 'TRASH') return;
    const assetIds = getDragAssetIds(assetId);
    if (!selectedAssetIds.includes(assetId)) selectAsset(assetId, 'single');
    setAssetContextMenu(null);
    setOriginalFileError(null);
    if (assetIds.length === 1 && dragLocalOriginal?.(assetId)) return;
    assetDragSession.begin(assetIds);
  };

  const batchDownloadSelectedOriginals = () => {
    if (isBatchDownloading) return;
    const selected = new Set(selectedAssetIds);
    const selectedAssets = assets.filter((asset) => selected.has(asset.id));
    if (selectedAssets.length < 2) return;
    setIsBatchDownloading(true);
    setOriginalFileError(null);
    void queueOriginalDownloads(selectedAssets).then(
      () => {
        setAssetContextMenu(null);
        setIsBatchDownloading(false);
      },
      () => {
        setAssetContextMenu(null);
        setIsBatchDownloading(false);
        setOriginalFileError((current) => ({
          message: t('批量下载原文件失败。'),
          id: (current?.id ?? 0) + 1,
        }));
      },
    );
  };

  const handleAssetDragEnd = () => {
    assetDragSession?.end();
    dragDepthRef.current = 0;
    setIsDragging(false);
  };

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    if (libraryView === 'PROCESSING' || libraryView === 'ACCOUNT') return;
    if (assetDragSession?.isOutboundDrag()) return;
    if (!isFileDrag(event)) return;
    event.preventDefault();
    importDragActiveRef.current = true;
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!importDragActiveRef.current) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      importDragActiveRef.current = false;
      setIsDragging(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (libraryView === 'PROCESSING' || libraryView === 'ACCOUNT') return;
    if (assetDragSession?.isOutboundDrag()) {
      event.preventDefault();
      assetDragSession.end();
      importDragActiveRef.current = false;
      dragDepthRef.current = 0;
      setIsDragging(false);
      return;
    }
    const files = transferFiles(event.dataTransfer);
    if (!isFileDrag(event) && !files.length) return;
    event.preventDefault();
    importDragActiveRef.current = false;
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (files.length) void importFiles(files);
  };

  return {
    desktopAssetDragBridge,
    assetDragSession,
    isDragging,
    originalFileError,
    setOriginalFileError,
    assetDragStatus,
    isBatchDownloading,
    assetActionPending,
    assetActionError,
    setAssetActionError,
    shareCopy,
    saveSelectedOriginal,
    copySelectedImage,
    handleAssetDragStart,
    batchDownloadSelectedOriginals,
    handleAssetDragEnd,
    handleDragEnter,
    handleDragLeave,
    handleDrop,
  };
}

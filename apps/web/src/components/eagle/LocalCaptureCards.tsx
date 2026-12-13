import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../i18n';
import type { EagleAssetListItem } from '../../lib/eagle-api';
import { desktopBridge, type DesktopLocalCapture } from '../../lib/media-resolver';
import type { EagleMasonryItem } from './eagle-masonry-layout';
import styles from './LocalCaptureCards.module.css';

const empty: DesktopLocalCapture[] = [];
const initialUploadRevision = 1;
const uniqueCaptureName = /\.\d{3}-[a-f\d]{8}\.(?:png|mp4)$/;

export function useLocalCaptureCards(
  scope: string | null,
  assets: readonly EagleAssetListItem[],
  search: string,
  showUnpublished: boolean,
) {
  const [snapshot, setSnapshot] = useState<{ scope: string; items: DesktopLocalCapture[] }>();
  const [preview, setPreview] = useState<{ scope: string; item: DesktopLocalCapture }>();
  const bridge = scope ? desktopBridge() : null;
  const local = snapshot?.scope === scope ? snapshot.items : empty;
  const open = preview?.scope === scope ? preview.item : null;

  useEffect(() => {
    if (!scope || !bridge?.listLocalCaptures || !bridge.onLocalCapturesChanged) return;
    let disposed = false;
    let latest = 0;
    const refresh = () => {
      const current = ++latest;
      void bridge.listLocalCaptures!().then(
        (items) => {
          if (!disposed && current === latest) setSnapshot({ scope, items });
        },
        () => {
          if (!disposed && current === latest) setSnapshot({ scope, items: empty });
        },
      );
    };
    const unsubscribe = bridge.onLocalCapturesChanged(refresh);
    refresh();
    return () => {
      disposed = true;
      unsubscribe();
      setSnapshot(undefined);
      setPreview(undefined);
    };
  }, [bridge, scope]);

  const { pending, originals, receipts } = useMemo(
    () => matchLocalCaptureCards(local, assets, search, showUnpublished),
    [assets, local, search, showUnpublished],
  );

  useEffect(() => {
    if (receipts.length)
      void bridge?.acknowledgePublishedCaptures?.(receipts).catch(() => undefined);
  }, [bridge, receipts]);

  return {
    pending,
    originals,
    preview: open && local.some((item) => item.id === open.id) ? open : null,
    open: (item: DesktopLocalCapture) => {
      if (scope) setPreview({ scope, item });
    },
    close: () => setPreview(undefined),
    drag: (id: string) => bridge?.dragLocalCapture?.(id),
  };
}

export function matchLocalCaptureCards(
  local: readonly DesktopLocalCapture[],
  assets: readonly EagleAssetListItem[],
  search: string,
  showUnpublished: boolean,
) {
  const byId = new Map<string, EagleAssetListItem>();
  const byName = new Map<string, EagleAssetListItem>();
  if (local.length) {
    for (const asset of assets) {
      byId.set(asset.id, asset);
      byName.set(asset.originalName, asset);
    }
  }
  const query = search.trim().normalize('NFKC').toLowerCase();
  const pending = new Map<string, DesktopLocalCapture>();
  const originals = new Map<string, DesktopLocalCapture>();
  const receipts: { id: string; assetId: string }[] = [];
  for (const item of local) {
    const asset = item.assetId
      ? byId.get(item.assetId)
      : uniqueCaptureName.test(item.name)
        ? byName.get(item.name)
        : undefined;
    if (asset) {
      // A replacement or edit must use the current library media.
      if (
        asset.mediaRevision === initialUploadRevision &&
        asset.mimeType === item.mimeType &&
        !originals.has(asset.id)
      )
        originals.set(asset.id, item);
      if (item.assetId && !item.acknowledged) receipts.push({ id: item.id, assetId: item.assetId });
    } else if (
      showUnpublished &&
      !item.acknowledged &&
      item.name.normalize('NFKC').toLowerCase().includes(query)
    ) {
      pending.set(item.id, item);
    }
  }
  return { pending, originals, receipts };
}

export function captureMediaUrl(id: string) {
  return `sekereagle-media://capture/${id}`;
}

export function LocalCaptureCard({
  item,
  layout,
  open,
  drag,
}: {
  item: DesktopLocalCapture;
  layout: EagleMasonryItem;
  open: (item: DesktopLocalCapture) => void;
  drag: (id: string) => void;
}) {
  return (
    <button
      type="button"
      className={styles.card}
      style={{ left: layout.left, top: layout.top, width: layout.width, height: layout.height }}
      draggable
      title={item.name}
      onClick={(event) => {
        event.stopPropagation();
        open(item);
      }}
      onDragStart={(event) => {
        event.preventDefault();
        event.stopPropagation();
        drag(item.id);
      }}
    >
      <LocalCaptureThumbnail item={item} />
      <span className={styles.name}>{item.name}</span>
      {item.failed && <span className={styles.status}>{t('等待自动重试')}</span>}
    </button>
  );
}

export function LocalCaptureThumbnail({ item }: { item: DesktopLocalCapture }) {
  return item.mimeType === 'video/mp4' ? (
    <video
      className={styles.thumbnail}
      src={captureMediaUrl(item.id)}
      preload="metadata"
      muted
      draggable={false}
    />
  ) : (
    <img
      className={styles.thumbnail}
      alt=""
      src={captureMediaUrl(item.id)}
      draggable={false}
      loading="lazy"
    />
  );
}

export function LocalCapturePreview({
  item,
  close,
}: {
  item: DesktopLocalCapture;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className={styles.dialog} aria-label={item.name} onClose={close}>
      <form method="dialog">
        <button type="submit">{t('关闭')}</button>
      </form>
      {item.mimeType === 'video/mp4' ? (
        <video src={captureMediaUrl(item.id)} controls autoPlay />
      ) : (
        <img alt={item.name} src={captureMediaUrl(item.id)} />
      )}
    </dialog>
  );
}

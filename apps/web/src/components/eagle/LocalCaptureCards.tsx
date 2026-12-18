import { useEffect, useMemo, useState } from 'react';
import type { EagleAssetListItem } from '../../lib/eagle-api';
import { desktopBridge, type DesktopLocalCapture } from '../../lib/media-resolver';
import styles from './LocalCaptureCards.module.css';

const empty: DesktopLocalCapture[] = [];
const initialUploadRevision = 1;
const uniqueCaptureName = /\.\d{3}-[a-f\d]{8}\.(?:png|mp4)$/;

export function useLocalCaptureCards(scope: string | null, assets: readonly EagleAssetListItem[]) {
  const [snapshot, setSnapshot] = useState<{ scope: string; items: DesktopLocalCapture[] }>();
  const bridge = scope ? desktopBridge() : null;
  const local = snapshot?.scope === scope ? snapshot.items : empty;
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
    };
  }, [bridge, scope]);

  const { originals, receipts } = useMemo(
    () => matchLocalCaptureCards(local, assets),
    [assets, local],
  );

  useEffect(() => {
    if (receipts.length)
      void bridge?.acknowledgePublishedCaptures?.(receipts).catch(() => undefined);
  }, [bridge, receipts]);

  return {
    originals,
    drag: (id: string) => bridge?.dragLocalCapture?.(id),
  };
}

export function matchLocalCaptureCards(
  local: readonly DesktopLocalCapture[],
  assets: readonly EagleAssetListItem[],
) {
  const byId = new Map<string, EagleAssetListItem>();
  const byName = new Map<string, EagleAssetListItem>();
  if (local.length) {
    for (const asset of assets) {
      byId.set(asset.id, asset);
      byName.set(asset.originalName, asset);
    }
  }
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
    }
  }
  return { originals, receipts };
}

export function captureMediaUrl(id: string) {
  return `sekereagle-media://capture/${id}`;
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

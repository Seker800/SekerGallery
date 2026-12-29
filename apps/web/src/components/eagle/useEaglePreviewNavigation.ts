import { useMemo } from 'react';
import type { EagleAssetListItem } from '../../lib/eagle-api';
import { selectEagleBrowseRendition } from '../../lib/eagle-browse-rendition';
import type { PreviewImage } from '../media/image-preview/useImagePreviewState';
import { getEagleLivePhotoContentUrl, getEaglePreviewContentUrl } from './eagle-media-sources';

/** Buttons and keyboard navigation share one filtered gallery order and the same boundaries. */
export function useEaglePreviewNavigation(
  assets: EagleAssetListItem[],
  image: PreviewImage | null,
  onChange: (image: PreviewImage) => void,
  resolveLocal?: (assetId: string) => string | null | undefined,
) {
  const open = Boolean(image?.assetId);
  const order = useMemo(() => {
    if (!open) return undefined;
    const images: EagleAssetListItem[] = [];
    const positions = new Map<string, number>();
    for (const asset of assets) {
      if (!asset.mimeType.startsWith('image/')) continue;
      if (!selectEagleBrowseRendition(asset) && !resolveLocal?.(asset.id)) continue;
      positions.set(asset.id, images.length);
      images.push(asset);
    }
    return { images, positions };
  }, [assets, open, resolveLocal]);

  return useMemo(() => {
    if (!order || !image?.assetId) return undefined;
    const index = order.positions.get(image.assetId);
    if (index === undefined) return undefined;
    const navigate = (target: EagleAssetListItem | undefined) =>
      target
        ? () => {
            const src = resolveLocal?.(target.id) ?? getEaglePreviewContentUrl(target);
            if (!src) return;
            onChange({
              src,
              alt: target.displayName,
              assetId: target.id,
              motionSrc: getEagleLivePhotoContentUrl(target),
            });
          }
        : undefined;
    return {
      previous: navigate(order.images[index - 1]),
      next: navigate(order.images[index + 1]),
      position: { current: index + 1, total: order.images.length },
    };
  }, [order, image?.assetId, onChange, resolveLocal]);
}

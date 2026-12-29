import { createEagleQueryKeys } from '../eagle/eagle-query-keys';
import { memo, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { IconChevronLeft, IconChevronRight, IconPhoto, IconStarFilled } from '@tabler/icons-react';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import type { EagleAssetListItem, EaglePhotoStack } from '../../lib/eagle-api';
import { getEagleRenditionContentUrl } from '../../lib/eagle-api';
import { t } from '../../i18n';
import styles from './PhotoStackFilmstrip.module.css';
export const stackAssetKey = (ownerId: string, assetId: string) =>
  createEagleQueryKeys(ownerId, 'PHOTO').photoStackAsset(assetId);
export function PhotoStackFilmstrip({
  stack,
  members,
  coverAction,
  selectedId,
  onSelect,
}: {
  stack: EaglePhotoStack;
  members?: ReadonlyMap<string, EagleAssetListItem>;
  coverAction: ReactNode;
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const viewport = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const selected = viewport.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    selected?.scrollIntoView?.({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }, [selectedId]);
  const page = (direction: number) =>
    viewport.current?.scrollBy({
      left: direction * viewport.current.clientWidth * 0.75,
      behavior: 'smooth',
    });
  return (
    <div className={styles.root}>
      <button
        className={styles.page}
        type="button"
        aria-label={t('向左滚动照片组')}
        onClick={() => page(-1)}
      >
        <IconChevronLeft size={18} />
      </button>
      <ol
        ref={viewport}
        className={styles.strip}
        aria-label={t('照片组缩略图')}
        onKeyDown={(event) => {
          const index = stack.assetIds.indexOf(selectedId);
          const next =
            event.key === 'ArrowLeft'
              ? Math.max(0, index - 1)
              : event.key === 'ArrowRight'
                ? Math.min(stack.assetIds.length - 1, index + 1)
                : event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? stack.assetIds.length - 1
                    : -1;
          if (next < 0) return;
          event.preventDefault();
          event.stopPropagation();
          const id = stack.assetIds[next];
          if (id) {
            onSelect(id);
            viewport.current?.querySelectorAll('button')[next]?.focus();
          }
        }}
      >
        {stack.assetIds.map((id, index) => (
          <StackThumbnail
            key={id}
            id={id}
            index={index}
            selected={id === selectedId}
            best={id === stack.bestAssetId}
            loaded={members?.get(id) ?? (id === stack.cover.id ? stack.cover : undefined)}
            viewport={viewport}
            onSelect={onSelect}
          />
        ))}
      </ol>
      <button
        className={styles.page}
        type="button"
        aria-label={t('向右滚动照片组')}
        onClick={() => page(1)}
      >
        <IconChevronRight size={18} />
      </button>
      {coverAction}
    </div>
  );
}
const StackThumbnail = memo(function StackThumbnail({
  id,
  index,
  selected,
  best,
  loaded,
  viewport,
  onSelect,
}: {
  id: string;
  index: number;
  selected: boolean;
  best: boolean;
  loaded?: EagleAssetListItem;
  viewport: RefObject<HTMLOListElement | null>;
  onSelect: (id: string) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (loaded || !button.current || visible || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { root: viewport.current, rootMargin: '0px 160px' },
    );
    observer.observe(button.current);
    return () => observer.disconnect();
  }, [loaded, visible, viewport]);
  return (
    <li className={styles.item}>
      <button
        ref={button}
        type="button"
        aria-label={t('查看第 {{value1}} 张照片', { value1: index + 1 })}
        aria-pressed={selected}
        tabIndex={selected ? 0 : -1}
        title={loaded?.displayName}
        onClick={() => onSelect(id)}
      >
        {loaded ? (
          <ThumbnailImage asset={loaded} />
        ) : visible || selected ? (
          <RemoteThumbnail id={id} />
        ) : (
          <IconPhoto size={20} />
        )}
        <span className={styles.number}>{index + 1}</span>
        {best && (
          <span className={styles.best} aria-label={t('当前主图')}>
            <IconStarFilled size={11} />
          </span>
        )}
      </button>
    </li>
  );
});

// Keep the button mounted and focused when a page supplies a missing member.
// Only visible, unloaded entries need a React Query subscription.
function RemoteThumbnail({ id }: { id: string }) {
  const { ownerId, api } = useLibraryWorkspace();
  const { data } = useQuery({
    queryKey: stackAssetKey(ownerId, id),
    queryFn: () => api.getEagleAsset(id),
  });
  return <ThumbnailImage asset={data} />;
}

function ThumbnailImage({ asset }: { asset?: EagleAssetListItem }) {
  const thumbnail = asset?.renditions
    .filter(
      (row) =>
        row.kind === 'THUMBNAIL' &&
        row.revision === asset.mediaRevision &&
        (!row.mimeType || row.mimeType.startsWith('image/')),
    )
    .sort((a, b) => (a.width ?? Infinity) - (b.width ?? Infinity))[0];
  const src =
    asset && thumbnail
      ? getEagleRenditionContentUrl(asset.id, thumbnail.id, thumbnail.kind, 'PHOTO')
      : undefined;
  return (
    <>
      {src ? (
        <img src={src} title={asset?.displayName} alt="" loading="lazy" draggable={false} />
      ) : (
        <IconPhoto size={20} />
      )}
      {asset?.photoMetadata && (
        <span className={styles.version}>
          {asset.photoMetadata.captureMetadataInherited ? t('已编辑') : t('原片')}
        </span>
      )}
    </>
  );
}

import { observeAcceptedOperation } from '../../lib/accepted-operation';
import { createEagleQueryKeys } from '../eagle/eagle-query-keys';
import {
  IconStack2,
  IconStar,
  IconStarFilled,
  IconLayersSubtract,
  IconSelectAll,
  IconTags,
} from '@tabler/icons-react';
import { PhotoStackFilmstrip, stackAssetKey } from './PhotoStackFilmstrip';
import { needsEagleImagePyramid } from '../eagle/eagle-media-sources';
import { useCompactLayout } from '../../hooks/useCompactLayout';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import type { EaglePhotoStack, EagleAssetListItem } from '../../lib/eagle-api';
import { updatePhotoGroup } from '../../lib/photo-management-api';
import { EagleAssetLightbox } from '../eagle/EagleAssetLightbox';
import { t } from '../../i18n';

export function PhotoStackLightbox({
  stack,
  initialAssetId,
  onClose,
  onLocate,
  onEdit,
  onSelectStack,
  onTagStack,
  onUngrouped,
}: {
  stack: EaglePhotoStack;
  initialAssetId?: string;
  onClose: () => void;
  onLocate?: (assetId: string) => Promise<void>;
  onEdit?: (asset: EagleAssetListItem) => void;
  onSelectStack?: (assetIds: string[]) => void;
  onTagStack?: (assetIds: string[]) => void;
  onUngrouped?: (stack: EaglePhotoStack) => void;
}) {
  const compact = useCompactLayout();
  const { ownerId, api } = useLibraryWorkspace();
  const client = useQueryClient();
  const [assetId, setAssetId] = useState(initialAssetId ?? stack.bestAssetId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const index = Math.max(0, stack.assetIds.indexOf(assetId));
  const currentId = stack.assetIds[index] ?? stack.cover.id;
  const asset = useQuery({
    queryKey: stackAssetKey(ownerId, currentId),
    queryFn: () => api.getEagleAsset(currentId),
    enabled: currentId !== stack.cover.id,
  });
  const displayed = currentId === stack.cover.id ? stack.cover : asset.data;
  const pyramid = useQuery({
    queryKey: createEagleQueryKeys(ownerId, 'PHOTO').pyramid(currentId),
    queryFn: ({ signal }) => api.getEaglePyramidDescriptor(currentId, signal),
    enabled: !!displayed && needsEagleImagePyramid(displayed.width, displayed.height),
    retry: false,
  });
  const select = (id: string) => {
    setError(null);
    setAssetId(id);
  };
  const move = (delta: number) => {
    setError(null);
    setAssetId(stack.assetIds[(index + delta + stack.assetIds.length) % stack.assetIds.length]);
  };
  async function changeCover() {
    setPending(true);
    setError(null);
    try {
      const result = await updatePhotoGroup(stack.id, { bestAssetId: currentId });
      if (observeAcceptedOperation(client, ownerId, 'PHOTO', result)) return;
      await client.invalidateQueries({ queryKey: createEagleQueryKeys(ownerId, 'PHOTO').root });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('操作失败'));
    } finally {
      setPending(false);
    }
  }
  return (
    <EagleAssetLightbox
      asset={displayed ?? stack.cover}
      loading={!displayed}
      loadError={asset.error?.message}
      onRetry={() => void asset.refetch()}
      descriptor={pyramid.data}
      collection={<PhotoStackFilmstrip stack={stack} selectedId={currentId} onSelect={select} />}
      onClose={onClose}
      onLocate={onLocate}
      onEdit={onEdit}
      navigation={{
        index,
        count: stack.assetIds.length,
        onPrevious: () => move(-1),
        onNext: () => move(1),
      }}
      actions={
        <StackActions compact={compact}>
          {onSelectStack && (
            <button
              type="button"
              aria-label={t('选择整组')}
              onClick={() => onSelectStack(stack.assetIds)}
            >
              <IconSelectAll size={16} />
              <span data-viewer-compact-label>{t('选择整组')}</span>
            </button>
          )}
          {onTagStack && (
            <button
              type="button"
              aria-label={t('为整组添加标签')}
              onClick={() => onTagStack(stack.assetIds)}
            >
              <IconTags size={16} />
              <span data-viewer-compact-label>{t('整组加标签')}</span>
            </button>
          )}
          <button
            type="button"
            aria-label={t('设为主图')}
            disabled={pending || !displayed || stack.bestAssetId === currentId}
            onClick={() => void changeCover()}
          >
            {stack.bestAssetId === currentId ? (
              <IconStarFilled size={16} />
            ) : (
              <IconStar size={16} />
            )}
            <span data-viewer-compact-label>
              {stack.bestAssetId === currentId ? t('当前主图') : t('设为主图')}
            </span>
          </button>
          <button
            type="button"
            aria-label={t('取消分组')}
            title={t('取消分组')}
            disabled={pending}
            onClick={() => {
              setPending(true);
              setError(null);
              void updatePhotoGroup(stack.id, { dismissed: true })
                .then(async (result) => {
                  if (observeAcceptedOperation(client, ownerId, 'PHOTO', result)) {
                    onUngrouped?.(stack);
                    onClose();
                    return;
                  }
                  await client.invalidateQueries({
                    queryKey: createEagleQueryKeys(ownerId, 'PHOTO').root,
                  });
                  onUngrouped?.(stack);
                  onClose();
                })
                .catch((reason: unknown) =>
                  setError(reason instanceof Error ? reason.message : t('操作失败')),
                )
                .finally(() => setPending(false));
            }}
          >
            <IconLayersSubtract size={16} />
            <span>{t('取消分组')}</span>
          </button>
          {error && <span role="alert">{error}</span>}
        </StackActions>
      }
    />
  );
}

function StackActions({ compact, children }: { compact: boolean; children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const element = menu.current;
    if (!element) return;
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !element.contains(event.target)) element.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, [compact]);
  if (compact) return <>{children}</>;
  return (
    <details ref={menu} data-viewer-menu>
      <summary aria-label={t('照片组')}>
        <IconStack2 size={19} />
        <span data-viewer-label>{t('照片组')}</span>
      </summary>
      <div role="group" aria-label={t('照片组')}>
        {children}
      </div>
    </details>
  );
}

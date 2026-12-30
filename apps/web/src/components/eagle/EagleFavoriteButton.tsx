import { getEagleWorkspaceCache } from './eagle-workspace-cache';
import { isAcceptedOperation } from '../../lib/accepted-operation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { IconHeart, IconHeartFilled } from '@tabler/icons-react';
import { t, tForLocale } from '../../i18n';
import type { EagleAssetListItem, EagleManualTag } from '../../lib/eagle-api';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import { createEagleQueryKeys } from './eagle-query-keys';

type FavoriteApi = Pick<
  ReturnType<typeof useLibraryWorkspace>['api'],
  | 'listEagleManualTags'
  | 'createEagleManualTag'
  | 'batchChangeEagleManualTags'
  | 'getEaglePrivacySettings'
>;
// Persisted names are independent of the display language and scoped by the existing API.
const FAVORITE_TAG = tForLocale('zh-CN', '收藏');
export function isFavoriteTag(tag: { name: string; systemKey?: string | null }) {
  return tag.systemKey === 'FAVORITE' || (!tag.systemKey && tag.name === FAVORITE_TAG);
}
export function isLibraryFavorite(asset: EagleAssetListItem) {
  return asset.manualTags?.some(isFavoriteTag) ?? false;
}
export async function setLibraryFavorite(
  api: FavoriteApi,
  assetIds: string[],
  enabled: boolean,
  cachedTags?: readonly EagleManualTag[],
) {
  if (!assetIds.length) return;
  // The system tag cannot be renamed, merged or deleted. Only reuse a positive
  // match. Visibility and privacy settings can change independently.
  let tag =
    cachedTags?.find((item) => item.systemKey === 'FAVORITE') ??
    (await api.listEagleManualTags()).find(isFavoriteTag);
  if (enabled && !tag) {
    try {
      tag = await api.createEagleManualTag({ name: FAVORITE_TAG });
    } catch (reason) {
      if (!(reason && typeof reason === 'object' && 'status' in reason && reason.status === 409))
        throw reason;
      tag = (await api.listEagleManualTags()).find(isFavoriteTag);
      if (!tag) throw reason;
    }
  }
  if (!tag) return;
  const privacy = await api.getEaglePrivacySettings();
  if (privacy.tagIds.includes(tag.id)) throw new Error(t('收藏标签被设为私密，请先在设置中调整。'));
  return api.batchChangeEagleManualTags({
    assetIds,
    addTagIds: enabled ? [tag.id] : [],
    removeTagIds: enabled ? [] : [tag.id],
  });
}
export async function toggleViewerFavorite(
  api: FavoriteApi,
  asset: EagleAssetListItem,
  favorite: boolean,
) {
  return setLibraryFavorite(api, [asset.id], !favorite);
}

export function useLibraryFavoriteCommand() {
  const { api, ownerId, libraryMode } = useLibraryWorkspace();
  const client = useQueryClient();
  return async (assetIds: string[], enabled: boolean) => {
    const keys = createEagleQueryKeys(ownerId, libraryMode);
    const tags = client.getQueryData<EagleManualTag[]>(keys.manualTags);
    const result = await setLibraryFavorite(api, assetIds, enabled, tags);
    if (isAcceptedOperation(result)) {
      getEagleWorkspaceCache(client, ownerId, libraryMode).operations.describe(
        result.id,
        enabled ? 'favorite' : 'unfavorite',
      );
    } else {
      await client.invalidateQueries({ queryKey: keys.root });
    }
    return result;
  };
}
interface FavoriteButtonProps {
  assetIds?: string[];
  assets: EagleAssetListItem[];
  disabled?: boolean;
  role?: 'menuitem';
  iconOnly?: boolean;
  onApplied?: () => void;
}
export function EagleFavoriteButton(props: FavoriteButtonProps) {
  const { ownerId, libraryMode } = useLibraryWorkspace();
  return (
    <FavoriteButton
      key={`${ownerId}:${libraryMode}:${(props.assetIds ?? props.assets.map((asset) => asset.id)).join(',')}`}
      {...props}
    />
  );
}
function FavoriteButton({
  assets,
  assetIds = assets.map((asset) => asset.id),
  disabled,
  role,
  iconOnly,
  onApplied,
}: FavoriteButtonProps) {
  const changeFavorite = useLibraryFavoriteCommand();
  const partial = assetIds.length !== assets.length;
  const allFavorite = !partial && assets.length > 0 && assets.every(isLibraryFavorite);
  const { ownerId, libraryMode } = useLibraryWorkspace();
  const operations = getEagleWorkspaceCache(useQueryClient(), ownerId, libraryMode).operations;
  const [confirmed, setConfirmed] = useState(allFavorite);
  const [submitting, setSubmitting] = useState(false);
  const [intent, setIntent] = useState<{ enabled: boolean; receipt?: string }>();
  // An accepted write still needs its receipt. Preview only the current button,
  // never cached tags or membership. Reconciliation publishes facts before finish.
  const waiting = useSyncExternalStore(operations.subscribe, () =>
    intent?.receipt ? Boolean(operations.get(intent.receipt)?.pending) : false,
  );
  const pending = submitting || waiting;
  const favorite = intent ? (pending ? intent.enabled : allFavorite) : confirmed;
  const [error, setError] = useState('');
  const locked = useRef(false);
  const alive = useRef(true);
  useEffect(() => setConfirmed(allFavorite), [allFavorite]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const toggle = async () => {
    if (locked.current || disabled || pending) return;
    locked.current = true;
    const enabled = !favorite;
    const single = assetIds.length === 1 && !partial;
    if (single) setIntent({ enabled });
    setSubmitting(true);
    setError('');
    try {
      const result = await changeFavorite(assetIds, enabled);
      if (!alive.current) return;
      if (isAcceptedOperation(result)) {
        if (single) setIntent({ enabled, receipt: result.id });
      } else {
        setConfirmed(enabled);
        setIntent(undefined);
      }
      onApplied?.();
    } catch (reason) {
      if (!alive.current) return;
      setIntent(undefined);
      setError(reason instanceof Error ? reason.message : t('操作失败'));
    } finally {
      locked.current = false;
      if (alive.current) setSubmitting(false);
    }
  };
  return (
    <>
      <button
        type="button"
        role={role}
        aria-pressed={favorite}
        aria-busy={pending}
        title={iconOnly ? undefined : t('使用收藏标签')}
        disabled={disabled || pending || !assetIds.length}
        onClick={() => void toggle()}
      >
        {favorite ? <IconHeartFilled size={18} /> : <IconHeart size={18} />}
        <span data-viewer-label={iconOnly}>
          {favorite ? t('已收藏') : partial ? t('收藏全部所选') : t('收藏')}
        </span>
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}

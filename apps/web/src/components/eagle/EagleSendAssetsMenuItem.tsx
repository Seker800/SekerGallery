import { LibraryActionConfirmation } from './EagleConfirmationDialog';
import { libraryLabel } from '../../lib/library-labels';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import { createPortal } from 'react-dom';
import type { LibraryMode } from '@sekereagle/library-core';
import { IconSend } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { useEnqueueAssetOperation } from './useAssetOperations';
import type { AssetOperationSummary } from '@sekereagle/library-core';
import styles from './EagleAssetActionMenu.module.css';

export function EagleSendAssetsMenuItem({
  assetIds,
  label,
  unloadedCount = 0,
  targetMode,
  disabled,
  reason,
  onQueued,
}: {
  assetIds: string[];
  label: string;
  unloadedCount?: number;
  targetMode: LibraryMode;
  disabled: boolean;
  reason?: string;
  onQueued: (result: AssetOperationSummary) => void | Promise<void>;
}) {
  const { libraryMode } = useLibraryWorkspace();
  const [confirming, setConfirming] = useState(false);
  const enqueue = useEnqueueAssetOperation('inline');
  const active = useRef(true),
    pendingRef = useRef(false);
  const [pending, setPending] = useState(false),
    [error, setError] = useState<string | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function send() {
    if (pendingRef.current || disabled) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await enqueue('SEND', assetIds, targetMode);
      if (active.current) {
        setConfirming(false);
        await onQueued(result);
      }
    } catch (cause) {
      if (active.current)
        setError(cause instanceof Error ? cause.message : t('发送失败，请重试。'));
    } finally {
      pendingRef.current = false;
      if (active.current) setPending(false);
    }
  }
  return (
    <>
      <button
        type="button"
        role="menuitem"
        aria-label={label}
        disabled={disabled || pending}
        aria-haspopup="dialog"
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
      >
        <IconSend size={15} />
        {pending ? t('提交中…') : label}
      </button>
      {reason && (
        <small className={styles.reason} role="note">
          {reason}
        </small>
      )}
      {confirming &&
        createPortal(
          <LibraryActionConfirmation
            decision={{
              title: label,
              description:
                t(
                  '将 {{count}} 项从「{{source}}」移到「{{target}}」。移动成功后，原图库不再保留这些项目，也不会放入回收站。',
                  {
                    count: assetIds.length,
                    source: libraryLabel(libraryMode),
                    target: libraryLabel(targetMode),
                  },
                ) +
                (unloadedCount
                  ? t('其中 {{count}} 项尚未加载。发送前会检查全部项目，仅支持已处理完成的图片。', {
                      count: unloadedCount,
                    })
                  : ''),
              confirmLabel: t('确认移动'),
              onConfirm: () => void send(),
            }}
            destructive={false}
            pending={pending}
            error={error ?? (disabled ? reason : undefined)}
            onClose={() => setConfirming(false)}
          />,
          document.body,
        )}
    </>
  );
}

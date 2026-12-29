import { type CSSProperties, type ReactNode } from 'react';
import { useLibraryMenu } from '../library/useLibraryMenu';
import { createPortal } from 'react-dom';
import { t } from '../../i18n';
import styles from './EagleAssetActionMenu.module.css';

/** Shared menu for right-click and explicit touch actions; domain actions stay with the caller. */
export function EagleAssetActionMenu({
  position,
  count,
  onClose,
  children,
}: {
  position: { x: number; y: number };
  count: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const menu = useLibraryMenu(true, onClose);
  return createPortal(
    <>
      <button
        className={styles.dismiss}
        type="button"
        tabIndex={-1}
        aria-label={t('关闭素材操作菜单')}
        onClick={onClose}
        onContextMenu={(event) => {
          event.preventDefault();
          onClose();
        }}
      />
      <div
        {...menu}
        className={styles.menu}
        role="menu"
        aria-label={t('素材操作')}
        style={{ '--menu-x': `${position.x}px`, '--menu-y': `${position.y}px` } as CSSProperties}
      >
        <div className={styles.title}>{t('已选择 {{value1}} 项', { value1: count })}</div>
        {children}
      </div>
    </>,
    document.body,
  );
}

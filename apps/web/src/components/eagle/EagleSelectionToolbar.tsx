import type { MouseEvent } from 'react';
import { IconCheck, IconDots, IconPhoto, IconX } from '@tabler/icons-react';
import { t } from '../../i18n';
import { useCompactLayout } from '../../hooks/useCompactLayout';
import styles from './EagleSelectionToolbar.module.css';
export function EagleSelectionToolbar({
  selecting,
  count,
  onToggle,
  onClear,
  onActions,
  onPreview,
  onBatchEdit,
  onSelectAllMatching,
  resolvingCount,
}: {
  selecting: boolean;
  count: number;
  onToggle: () => void;
  onClear?: () => void;
  onActions: (event: MouseEvent<HTMLButtonElement>) => void;
  onPreview?: () => void;
  onBatchEdit?: () => void;
  onSelectAllMatching?: () => void;
  resolvingCount?: number | null;
}) {
  const compact = useCompactLayout();
  const active = selecting || count > 0;
  return (
    <div
      className={`${styles.root} ${compact && !active ? styles.idle : ''}`}
      role="toolbar"
      aria-label={t('图片选择')}
    >
      <button type="button" aria-pressed={selecting} onClick={onToggle}>
        {selecting ? <IconX size={17} /> : <IconCheck size={17} />}
        {selecting ? t('取消选择') : t('选择')}
      </button>
      <span className={styles.count} aria-live="polite" aria-atomic="true">
        {count
          ? t('已选择 {{value1}} 项', { value1: count })
          : selecting
            ? t('点选要管理的图片')
            : ''}
      </span>
      {!selecting && count > 0 && onClear && (
        <button type="button" aria-label={t('取消选择')} title={t('取消选择')} onClick={onClear}>
          <IconX size={17} />
        </button>
      )}
      {onSelectAllMatching && count > 0 && (!compact || active) && (
        <button type="button" onClick={onSelectAllMatching}>
          {resolvingCount === null || resolvingCount === undefined
            ? t('选择全部匹配项')
            : t('取消选择全部（已读取 {{count}} 项）', { count: resolvingCount })}
        </button>
      )}
      {onPreview && (!compact || active) && (
        <button type="button" aria-label={t('查看所选图片')} onClick={onPreview}>
          <IconPhoto size={17} />
          {t('查看大图')}
        </button>
      )}
      {onBatchEdit && (!compact || active) && (
        <button type="button" disabled={!count} onClick={onBatchEdit}>
          {t('套用编辑参数')}
        </button>
      )}
      {(!compact || active) && (
        <button type="button" disabled={!count} aria-haspopup="menu" onClick={onActions}>
          <IconDots size={18} />
          {t('操作')}
        </button>
      )}
    </div>
  );
}

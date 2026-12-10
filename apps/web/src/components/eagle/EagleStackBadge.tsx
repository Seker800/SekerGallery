import { IconHeartFilled, IconLayersIntersect } from '@tabler/icons-react';
import { t } from '../../i18n';
import styles from './EagleStackBadge.module.css';

export function EagleStackBadge({
  count,
  favorite = false,
}: {
  count: number;
  favorite?: boolean;
}) {
  if (count < 2 && !favorite) return null;
  const stackLabel = t('照片组，共 {{value1}} 张', { value1: count });
  const favoriteLabel = t('已收藏');
  return (
    <span className={styles.badges}>
      {favorite && (
        <span className={styles.badge} role="img" aria-label={favoriteLabel} title={favoriteLabel}>
          <IconHeartFilled size={14} className={styles.heart} aria-hidden="true" />
        </span>
      )}
      {count >= 2 && (
        <span className={styles.badge} role="img" aria-label={stackLabel} title={stackLabel}>
          <IconLayersIntersect size={14} aria-hidden="true" />
          <span>{count}</span>
        </span>
      )}
    </span>
  );
}

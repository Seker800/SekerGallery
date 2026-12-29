import { useMemo, useState } from 'react';
import { t } from '../../i18n';
import type { EagleManualTag } from '../../lib/eagle-api';
import { indexLibraryTags, searchLibraryTags } from './eagle-tag-index';
import { EagleVirtualList } from './EagleVirtualList';
import styles from './LibraryTagChoices.module.css';

export function LibraryTagChoices({
  tags,
  search,
  selectedIds,
  onToggle,
}: {
  tags: EagleManualTag[];
  search: string;
  selectedIds: string[];
  onToggle: (id: string) => void;
}) {
  // Pin the initial selection on open, without moving a row under the pointer.
  const [pinned] = useState(selectedIds);
  const indexedTags = useMemo(() => indexLibraryTags(tags), [tags]);
  const results = useMemo(
    () => searchLibraryTags(indexedTags, search, pinned),
    [indexedTags, search, pinned],
  );
  const checked = useMemo(() => new Set(selectedIds), [selectedIds]);
  if (!results.length) return <p className={styles.empty}>{t('没有匹配的标签')}</p>;
  return (
    <EagleVirtualList
      className={styles.list}
      ariaLabel={t('所有标签列表')}
      items={results}
      rowHeight={34}
      viewportHeight={300}
      itemKey={({ tag }) => tag.id}
      renderItem={({ tag }) => (
        <label className={styles.row}>
          <input type="checkbox" checked={checked.has(tag.id)} onChange={() => onToggle(tag.id)} />
          <span className={styles.dot} style={{ background: tag.color ?? undefined }} />
          <span className={styles.name} title={tag.name}>
            {tag.name}
          </span>
          <small>{tag.assetCount}</small>
        </label>
      )}
    />
  );
}

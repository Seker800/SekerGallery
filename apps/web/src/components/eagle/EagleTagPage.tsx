import { t } from '../../i18n';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type MouseEvent,
} from 'react';
import {
  IconBookmark,
  IconCheck,
  IconChevronRight,
  IconEdit,
  IconLayoutGrid,
  IconList,
  IconPlus,
  IconSearch,
  IconStar,
  IconStarFilled,
  IconTags,
  IconTrash,
} from '@tabler/icons-react';
import type { EagleManualTag, EagleManualTagGroup } from '../../lib/eagle-api';
import {
  compareEagleTagIndexes,
  compareEagleTagSections,
  createEagleTagIndex,
  createLibraryTagMatcher,
} from './eagle-tag-index';
import styles from './EagleTagPage.module.css';
import {
  LibraryActionConfirmation,
  type LibraryDecision,
  EagleConfirmationDialog,
} from './EagleConfirmationDialog';
type TagScope = 'ALL' | 'UNCATEGORIZED' | 'STARRED' | `GROUP:${string}`;
type SortMode = 'NAME_ASC' | 'COUNT_DESC' | 'COUNT_ASC';
type LayoutMode = 'GRID' | 'LIST';

function isSystemTag(tag: EagleManualTag): boolean {
  return Boolean(tag.systemKey);
}
const TAG_PAGE_SIZE = 120;
const TAG_COLORS = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#78716c',
] as const;
export interface EagleManualTagChanges {
  name?: string;
  color?: string | null;
  groupId?: string | null;
  isStarred?: boolean;
}
interface EagleTagPageProps {
  manualTags: EagleManualTag[];
  manualTagGroups: EagleManualTagGroup[];
  creating?: boolean;
  busy?: boolean;
  error?: string;
  batchFailure?: { completed: number; items: EagleManualTag[]; retry: () => void };
  onCreateManualTag: (name: string) => Promise<EagleManualTag | void>;
  onCreateManualTagGroup: (name: string) => Promise<EagleManualTagGroup | void>;
  onUpdateManualTags: (tags: EagleManualTag[], changes: EagleManualTagChanges) => Promise<unknown>;
  onDeleteManualTags: (tags: EagleManualTag[]) => void;
  onUpdateManualTagGroup: (
    group: EagleManualTagGroup,
    changes: {
      name?: string;
      color?: string | null;
    },
  ) => Promise<unknown>;
  onDeleteManualTagGroup: (group: EagleManualTagGroup) => Promise<unknown> | void;
  onSelectTag: (tagId: string) => void;
  onMergeManualTags?: (sources: EagleManualTag[], target: EagleManualTag) => Promise<void>;
}
export function EagleTagPage({
  manualTags,
  manualTagGroups,
  creating,
  busy,
  error,
  batchFailure,
  onCreateManualTag,
  onCreateManualTagGroup,
  onUpdateManualTags,
  onDeleteManualTags,
  onUpdateManualTagGroup,
  onDeleteManualTagGroup,
  onSelectTag,
  onMergeManualTags,
}: EagleTagPageProps) {
  const allTags = manualTags;
  const [scope, setScope] = useState<TagScope>('ALL');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortMode>('NAME_ASC');
  const [layout, setLayout] = useState<LayoutMode>('GRID');
  const [page, setPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [newTagName, setNewTagName] = useState('');
  const [newGroupName, setNewGroupName] = useState('');
  const [showGroupCreator, setShowGroupCreator] = useState(false);
  const [editingTag, setEditingTag] = useState<EagleManualTag | null>(null);
  const [editingGroup, setEditingGroup] = useState<EagleManualTagGroup | null>(null);
  const [editName, setEditName] = useState('');
  const [pendingAction, setPendingAction] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [decision, setDecision] = useState<LibraryDecision | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergePending, setMergePending] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const anchorIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!highlightId) return;
    const timer = window.setTimeout(() => setHighlightId(null), 2_400);
    return () => window.clearTimeout(timer);
  }, [highlightId]);
  const tagIndexes = useMemo(
    () => new Map(allTags.map((tag) => [tag.id, createEagleTagIndex(tag)])),
    [allTags],
  );
  const sortedTags = useMemo(() => {
    const filtered = allTags.filter((tag) => {
      const manualTag = tag;
      if (scope === 'UNCATEGORIZED') return manualTag.groupId === null;
      if (scope === 'STARRED') return manualTag.isStarred;
      if (scope.startsWith('GROUP:')) return manualTag.groupId === scope.slice(6);
      return true;
    });
    return filtered.sort((left, right) => {
      const leftIndex = tagIndexes.get(left.id)!;
      const rightIndex = tagIndexes.get(right.id)!;
      if (sort === 'COUNT_DESC')
        return right.assetCount - left.assetCount || compareEagleTagIndexes(leftIndex, rightIndex);
      if (sort === 'COUNT_ASC')
        return left.assetCount - right.assetCount || compareEagleTagIndexes(leftIndex, rightIndex);
      return compareEagleTagIndexes(leftIndex, rightIndex);
    });
  }, [allTags, scope, sort, tagIndexes]);
  const visibleTags = useMemo(() => {
    if (!query.trim()) return sortedTags;
    const match = createLibraryTagMatcher(query);
    return sortedTags.filter((tag) => match(tagIndexes.get(tag.id)!) !== null);
  }, [query, sortedTags, tagIndexes]);
  const pageCount = Math.max(1, Math.ceil(visibleTags.length / TAG_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageTags = useMemo(
    () => visibleTags.slice(currentPage * TAG_PAGE_SIZE, (currentPage + 1) * TAG_PAGE_SIZE),
    [currentPage, visibleTags],
  );
  useEffect(() => {
    setPage(0);
  }, [query, scope, sort]);
  const sections = useMemo(() => {
    if (sort !== 'NAME_ASC') return [[t('标签'), pageTags]] as const;
    const grouped = new Map<string, typeof pageTags>();
    pageTags.forEach((tag) => {
      const key = tagIndexes.get(tag.id)?.section ?? t('其他');
      const group = grouped.get(key);
      if (group) group.push(tag);
      else grouped.set(key, [tag]);
    });
    return [...grouped.entries()].sort(([left], [right]) => compareEagleTagSections(left, right));
  }, [pageTags, sort, tagIndexes]);
  useEffect(() => {
    // Keep selection across pages, never across invisible search results.
    if (!selectedIds.length && !anchorIdRef.current) return;
    const validIds = new Set(visibleTags.map((tag) => tag.id));
    if (anchorIdRef.current && !validIds.has(anchorIdRef.current)) anchorIdRef.current = null;
    setSelectedIds((current) =>
      current.every((id) => validIds.has(id)) ? current : current.filter((id) => validIds.has(id)),
    );
  }, [visibleTags]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedManualTags = useMemo(
    () => manualTags.filter((tag) => selectedSet.has(tag.id)),
    [manualTags, selectedSet],
  );
  const activeGroup = scope.startsWith('GROUP:')
    ? (manualTagGroups.find((group) => group.id === scope.slice(6)) ?? null)
    : null;
  const changeScope = (nextScope: TagScope) => {
    setScope(nextScope);
    setSelectedIds([]);
    anchorIdRef.current = null;
  };
  const handleTagClick = (event: MouseEvent<HTMLButtonElement>, tagId: string) => {
    const visibleIds = pageTags.map((tag) => tag.id);
    if (event.shiftKey && anchorIdRef.current) {
      const start = visibleIds.indexOf(anchorIdRef.current);
      const end = visibleIds.indexOf(tagId);
      if (start !== -1 && end !== -1) {
        setSelectedIds(visibleIds.slice(Math.min(start, end), Math.max(start, end) + 1));
        return;
      }
    }
    if (event.ctrlKey || event.metaKey) {
      setSelectedIds((current) =>
        current.includes(tagId) ? current.filter((id) => id !== tagId) : [...current, tagId],
      );
    } else {
      setSelectedIds([tagId]);
    }
    anchorIdRef.current = tagId;
  };
  const actionFailure = (cause: unknown) => {
    setActionError(cause instanceof Error ? cause.message : t('操作失败'));
  };
  const submitTag = async (event: FormEvent) => {
    event.preventDefault();
    const name = newTagName.normalize('NFKC').trim();
    if (!name || pendingAction) return;
    setPendingAction(true);
    setActionError(null);
    try {
      const created = await onCreateManualTag(name);
      setNewTagName('');
      if (created && typeof created === 'object' && 'id' in created) {
        setScope('ALL');
        setPage(0);
        setQuery(created.name);
        setHighlightId(created.id);
      }
    } catch (cause) {
      actionFailure(cause);
    } finally {
      setPendingAction(false);
    }
  };
  const submitGroup = async (event: FormEvent) => {
    event.preventDefault();
    const name = newGroupName.normalize('NFKC').trim();
    if (!name || pendingAction) return;
    setPendingAction(true);
    setActionError(null);
    try {
      await onCreateManualTagGroup(name);
      setNewGroupName('');
      setShowGroupCreator(false);
    } catch (cause) {
      actionFailure(cause);
    } finally {
      setPendingAction(false);
    }
  };
  const startTagEdit = () => {
    const tag = selectedManualTags[0];
    if (!tag || isSystemTag(tag)) return;
    setEditingTag(tag);
    setEditingGroup(null);
    setEditName(tag.name);
  };
  const startGroupEdit = () => {
    if (!activeGroup) return;
    setEditingGroup(activeGroup);
    setEditingTag(null);
    setEditName(activeGroup.name);
  };
  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    const name = editName.normalize('NFKC').trim();
    if (!name || pendingAction || (editingTag && isSystemTag(editingTag))) return;
    setPendingAction(true);
    setActionError(null);
    try {
      if (editingTag) await onUpdateManualTags([editingTag], { name });
      if (editingGroup) await onUpdateManualTagGroup(editingGroup, { name });
      setHighlightId(editingTag?.id ?? null);
      setEditingTag(null);
      setEditingGroup(null);
    } catch (cause) {
      actionFailure(cause);
    } finally {
      setPendingAction(false);
    }
  };
  const applyTagChanges = async (changes: EagleManualTagChanges) => {
    if (selectedManualTags.length === 0) return;
    setPendingAction(true);
    setActionError(null);
    try {
      await onUpdateManualTags(selectedManualTags, changes);
    } catch (cause) {
      actionFailure(cause);
    } finally {
      setPendingAction(false);
    }
  };
  const updateColor = (color: string | null) => applyTagChanges({ color });
  const selectAllFiltered = () => setSelectedIds(visibleTags.map((tag) => tag.id));
  const clearSelected = () => setSelectedIds([]);
  const updateGroupColor = async (color: string | null) => {
    if (!activeGroup || pendingAction) return;
    setPendingAction(true);
    setActionError(null);
    try {
      await onUpdateManualTagGroup(activeGroup, { color });
    } catch (cause) {
      actionFailure(cause);
    } finally {
      setPendingAction(false);
    }
  };
  const deleteTags = () => {
    if (selectedManualTags.length === 0 || selectedManualTags.some(isSystemTag)) return;
    const label =
      selectedManualTags.length === 1
        ? `“${selectedManualTags[0].name}”`
        : t('{{value1}} 个标签', {
            value1: selectedManualTags.length,
          });
    setDecision({
      title: t('删除标签'),
      description: t('删除{{value1}}？素材本身不会被删除。', { value1: label }),
      confirmLabel: t('删除'),
      onConfirm: () => {
        setDecision(null);
        onDeleteManualTags(selectedManualTags);
      },
    });
  };
  const removeGroup = async (group: EagleManualTagGroup) => {
    setDecision(null);
    setPendingAction(true);
    setActionError(null);
    try {
      await onDeleteManualTagGroup(group);
      changeScope('UNCATEGORIZED');
    } catch (cause) {
      actionFailure(cause);
    } finally {
      setPendingAction(false);
    }
  };
  const deleteGroup = () => {
    if (!activeGroup) return;
    setDecision({
      title: t('删除标签组'),
      description: t('删除标签组“{{value1}}”？组内标签会移到未分类。', {
        value1: activeGroup.name,
      }),
      confirmLabel: t('删除'),
      onConfirm: () => void removeGroup(activeGroup),
    });
  };
  const closeMerge = () => {
    if (mergePending) return;
    setMergeOpen(false);
    setMergeError(null);
  };
  const mergeTarget = selectedManualTags.find((tag) => tag.id === mergeTargetId);
  const mergeSources = selectedManualTags.filter((tag) => tag.id !== mergeTargetId);
  const mergePrivateSource = mergeSources.find((tag) => tag.marksAssetsPrivate);
  const mergeBlocked =
    !mergeTarget ||
    mergeSources.length === 0 ||
    Boolean(mergePrivateSource) ||
    [...mergeSources, mergeTarget].some(isSystemTag);
  const submitMerge = async () => {
    if (mergeBlocked || !mergeTarget || !onMergeManualTags || mergePending) return;
    setMergePending(true);
    setMergeError(null);
    try {
      await onMergeManualTags(mergeSources, mergeTarget);
      setSelectedIds([]);
      setMergeOpen(false);
      setActionError(null);
    } catch (cause) {
      setMergeError(cause instanceof Error ? cause.message : t('合并标签失败，请重试。'));
    } finally {
      setMergePending(false);
    }
  };
  return (
    <section className={styles.page} aria-label={t('人工标签管理')}>
      <aside className={styles.scopePanel}>
        <div className={styles.scopeHeader}>
          <span>
            <IconTags size={16} />
          </span>
          <strong>{t('人工标签')}</strong>
        </div>
        <nav aria-label={t('人工标签导航')}>
          <button
            type="button"
            className={scope === 'ALL' ? styles.scopeActive : undefined}
            onClick={() => changeScope('ALL')}
          >
            <IconBookmark size={15} />
            <span>{t('全部标签')}</span>
            <small>{allTags.length}</small>
          </button>
          <button
            type="button"
            className={scope === 'UNCATEGORIZED' ? styles.scopeActive : undefined}
            onClick={() => changeScope('UNCATEGORIZED')}
          >
            <IconTags size={15} />
            <span>{t('未分类')}</span>
            <small>{manualTags.filter((tag) => tag.groupId === null).length}</small>
          </button>
          <button
            type="button"
            className={scope === 'STARRED' ? styles.scopeActive : undefined}
            onClick={() => changeScope('STARRED')}
          >
            <IconStar size={15} />
            <span>{t('常用标签')}</span>
            <small>{manualTags.filter((tag) => tag.isStarred).length}</small>
          </button>
        </nav>

        {
          <div className={styles.groupSection}>
            <div className={styles.sectionLabel}>
              <span>{t('标签组')}</span>
              <button
                type="button"
                aria-label={t('新建标签组')}
                onClick={() => setShowGroupCreator((value) => !value)}
              >
                <IconPlus size={14} />
              </button>
            </div>
            {showGroupCreator && (
              <form className={styles.groupForm} onSubmit={(event) => void submitGroup(event)}>
                <input
                  autoFocus
                  aria-label={t('标签组名称')}
                  maxLength={64}
                  placeholder={t('新标签组')}
                  value={newGroupName}
                  onChange={(event) => setNewGroupName(event.target.value)}
                />
                <button type="submit" disabled={!newGroupName.trim() || busy}>
                  <IconCheck size={14} />
                </button>
              </form>
            )}
            <div className={styles.groupList}>
              {manualTagGroups.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  className={scope === `GROUP:${group.id}` ? styles.scopeActive : undefined}
                  onClick={() => changeScope(`GROUP:${group.id}`)}
                >
                  <span
                    className={styles.groupDot}
                    style={{ '--tag-color': group.color ?? '#6d727a' } as CSSProperties}
                  />
                  <span>{group.name}</span>
                  <small>{group.tagCount}</small>
                </button>
              ))}
              {manualTagGroups.length === 0 && <p>{t('还没有标签组')}</p>}
            </div>
            {activeGroup && (
              <div className={styles.groupActions}>
                <label className={styles.groupColorControl} title={t('标签组颜色')}>
                  <input
                    type="color"
                    aria-label={t('标签组颜色')}
                    value={activeGroup.color ?? '#6d727a'}
                    disabled={pendingAction}
                    onChange={(event) => void updateGroupColor(event.currentTarget.value)}
                  />
                </label>
                <button
                  type="button"
                  aria-label={t('清除标签组颜色')}
                  disabled={pendingAction}
                  onClick={() => void updateGroupColor(null)}
                >
                  ×
                </button>
                <button type="button" onClick={startGroupEdit} disabled={pendingAction}>
                  <IconEdit size={13} />
                  {' ' + t('重命名') + ' '}
                </button>
                <button type="button" onClick={deleteGroup} disabled={pendingAction}>
                  <IconTrash size={13} />
                  {' ' + t('删除') + ' '}
                </button>
              </div>
            )}
          </div>
        }
      </aside>

      <div className={styles.directory}>
        <h1 id="eagle-library-title" className={styles.visuallyHidden}>
          {t('人工标签')}
        </h1>
        <header className={styles.toolbar}>
          <div className={styles.toolbarPrimary}>
            <strong>
              {scope === 'ALL'
                ? t('全部标签')
                : (activeGroup?.name ??
                  (
                    {
                      UNCATEGORIZED: t('未分类'),
                      STARRED: t('常用标签'),
                    } as Record<string, string>
                  )[scope])}
            </strong>
            <span>{visibleTags.length}</span>
            {selectedIds.length > 0 && (
              <em>
                {t('已选择') + ' '}
                {selectedIds.length}
                {' ' + t('个')}
              </em>
            )}
          </div>
          <div className={styles.toolbarControls}>
            <label className={styles.searchBox}>
              <IconSearch size={15} />
              <input
                type="search"
                aria-label={t('搜索{{value1}}', {
                  value1: t('人工标签'),
                })}
                placeholder={t('搜索标签')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <select
              aria-label={t('标签排序')}
              value={sort}
              onChange={(event) => setSort(event.target.value as SortMode)}
            >
              <option value="NAME_ASC">{t('按名称')}</option>
              <option value="COUNT_DESC">{t('使用数：高到低')}</option>
              <option value="COUNT_ASC">{t('使用数：低到高')}</option>
            </select>
            <div className={styles.layoutSwitch}>
              <button
                type="button"
                aria-label={t('网格视图')}
                aria-pressed={layout === 'GRID'}
                onClick={() => setLayout('GRID')}
              >
                <IconLayoutGrid size={16} />
              </button>
              <button
                type="button"
                aria-label={t('列表视图')}
                aria-pressed={layout === 'LIST'}
                onClick={() => setLayout('LIST')}
              >
                <IconList size={16} />
              </button>
            </div>
          </div>
        </header>

        {
          <div className={styles.managementBar}>
            <form className={styles.createForm} onSubmit={(event) => void submitTag(event)}>
              <IconPlus size={15} />
              <input
                aria-label={t('新建人工标签')}
                maxLength={64}
                placeholder={t('新建标签')}
                value={newTagName}
                onChange={(event) => setNewTagName(event.target.value)}
              />
              <button
                type="submit"
                disabled={!newTagName.trim() || creating || busy || pendingAction}
              >
                {' ' + t('创建') + ' '}
              </button>
            </form>
            {selectedManualTags.length > 0 && (
              <div className={styles.selectionActions}>
                <button
                  type="button"
                  disabled={pendingAction || selectedIds.length === visibleTags.length}
                  onClick={selectAllFiltered}
                >
                  {t('全选筛选结果')}
                </button>
                <button type="button" disabled={pendingAction} onClick={clearSelected}>
                  {t('清除选择')}
                </button>
                {selectedManualTags.length >= 2 && onMergeManualTags && (
                  <button
                    type="button"
                    disabled={pendingAction}
                    onClick={() => {
                      setMergeTargetId(selectedManualTags[0]?.id ?? '');
                      setMergeError(null);
                      setMergeOpen(true);
                    }}
                  >
                    {t('合并…')}
                  </button>
                )}
                <div className={styles.colorPicker} role="group" aria-label={t('标签颜色')}>
                  {TAG_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={t('设置颜色 {{value1}}', { value1: color })}
                      title={color}
                      className={styles.colorSwatch}
                      style={{ background: color }}
                      disabled={pendingAction}
                      onClick={() => void updateColor(color)}
                    />
                  ))}
                  <button
                    type="button"
                    aria-label={t('清除颜色')}
                    disabled={pendingAction}
                    className={styles.colorClear}
                    onClick={() => void updateColor(null)}
                  >
                    ×
                  </button>
                </div>
                <button
                  type="button"
                  aria-label={
                    selectedManualTags.every((tag) => tag.isStarred) ? t('取消常用') : t('设为常用')
                  }
                  disabled={pendingAction}
                  onClick={() =>
                    void applyTagChanges({
                      isStarred: !selectedManualTags.every((tag) => tag.isStarred),
                    })
                  }
                >
                  {selectedManualTags.every((tag) => tag.isStarred) ? (
                    <IconStarFilled size={14} />
                  ) : (
                    <IconStar size={14} />
                  )}
                  {selectedManualTags.every((tag) => tag.isStarred) ? t('取消常用') : t('设为常用')}
                </button>
                <select
                  aria-label={t('移动到标签组')}
                  defaultValue=""
                  disabled={pendingAction}
                  onChange={(event) => {
                    void applyTagChanges({
                      groupId: event.target.value === '__uncategorized' ? null : event.target.value,
                    });
                    event.target.value = '';
                  }}
                >
                  <option value="">{t('移动到标签组…')}</option>
                  <option value="__uncategorized">{t('未分类')}</option>
                  {manualTagGroups.map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.name}
                    </option>
                  ))}
                </select>
                {selectedManualTags.length === 1 && (
                  <button
                    type="button"
                    onClick={startTagEdit}
                    disabled={isSystemTag(selectedManualTags[0])}
                    title={isSystemTag(selectedManualTags[0]) ? t('系统标签不能改名') : undefined}
                  >
                    <IconEdit size={14} />
                    {' ' + t('重命名') + ' '}
                  </button>
                )}
                <button
                  type="button"
                  className={styles.danger}
                  onClick={deleteTags}
                  disabled={selectedManualTags.some(isSystemTag)}
                  title={selectedManualTags.some(isSystemTag) ? t('系统标签不能删除') : undefined}
                >
                  <IconTrash size={14} />
                  {' ' + t('删除') + ' '}
                </button>
              </div>
            )}
          </div>
        }

        {(editingTag || editingGroup) && (
          <form className={styles.editBar} onSubmit={(event) => void submitEdit(event)}>
            <label>
              {editingTag ? t('重命名标签') : t('重命名标签组')}
              <input
                autoFocus
                maxLength={64}
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
              />
            </label>
            <button type="submit" disabled={!editName.trim() || busy || pendingAction}>
              {' ' + t('保存') + ' '}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingTag(null);
                setEditingGroup(null);
              }}
            >
              {' ' + t('取消') + ' '}
            </button>
          </form>
        )}
        {error && <p className={styles.error}>{error}</p>}
        {actionError && (
          <p className={styles.error} role="alert">
            {actionError}
          </p>
        )}
        {batchFailure && (
          <div role="status">
            <p>
              {t('已完成 {{value1}} 项，待重试 {{value2}} 项', {
                value1: batchFailure.completed,
                value2: batchFailure.items.length,
              })}
            </p>
            <ul>
              {batchFailure.items.map((tag) => (
                <li key={tag.id}>{tag.name}</li>
              ))}
            </ul>
            <button type="button" disabled={busy} onClick={batchFailure.retry}>
              {t('重试未完成项')}
            </button>
          </div>
        )}

        <div className={styles.catalog}>
          <ul
            className={styles.tagList}
            aria-label={t('{{value1}}目录', {
              value1: t('人工标签'),
            })}
            data-layout={layout.toLowerCase()}
          >
            {sections.map(([sectionName, tags]) => (
              <li className={styles.catalogSection} key={sectionName}>
                <div className={styles.catalogHeading}>
                  <span>{sectionName}</span>
                  <small>{tags.length}</small>
                </div>
                <ul>
                  {tags.map((tag) => {
                    const manualTag = tag;
                    const selected = selectedSet.has(tag.id);
                    return (
                      <li key={tag.id}>
                        <button
                          type="button"
                          aria-label={t('{{value1}} {{value2}}，{{value3}} 项素材，双击查看', {
                            value1: t('人工标签'),
                            value2: tag.name,
                            value3: tag.assetCount,
                          })}
                          aria-pressed={selected}
                          className={`${selected ? styles.tagSelected : ''} ${highlightId === tag.id ? styles.tagHighlight : ''}`}
                          onClick={(event) => handleTagClick(event, tag.id)}
                          onDoubleClick={() => onSelectTag(tag.id)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') onSelectTag(tag.id);
                            if (event.key === 'Escape') setSelectedIds([]);
                          }}
                        >
                          <span
                            className={styles.tagBullet}
                            style={
                              {
                                '--tag-color': manualTag.color ?? '#777b82',
                              } as CSSProperties
                            }
                          />
                          <span className={styles.tagName}>{tag.name}</span>
                          {manualTag?.isStarred && (
                            <IconStarFilled className={styles.star} size={12} />
                          )}
                          <small>{tag.assetCount}</small>
                          <IconChevronRight className={styles.openHint} size={13} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
          {pageCount > 1 && (
            <nav className={styles.pagination} aria-label={t('标签分页')}>
              <button
                type="button"
                disabled={currentPage === 0}
                onClick={() => setPage((value) => Math.max(0, value - 1))}
              >
                {t('上一页')}
              </button>
              <span>{`${currentPage + 1} / ${pageCount}`}</span>
              <button
                type="button"
                disabled={currentPage >= pageCount - 1}
                onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}
              >
                {t('下一页')}
              </button>
            </nav>
          )}
          {visibleTags.length === 0 && (
            <div className={styles.empty}>{query ? t('没有匹配的标签') : t('这里还没有标签')}</div>
          )}
        </div>
      </div>

      {decision && (
        <LibraryActionConfirmation decision={decision} onClose={() => setDecision(null)} />
      )}
      {mergeOpen && (
        <EagleConfirmationDialog
          title={t('合并标签')}
          description={
            <>
              <p>{t('把所选标签的素材并入目标标签，然后删除其余源标签。')}</p>
              <label>
                <span>{t('目标标签')}</span>
                <select
                  aria-label={t('合并目标标签')}
                  value={mergeTargetId}
                  disabled={mergePending}
                  onChange={(event) => setMergeTargetId(event.currentTarget.value)}
                >
                  {selectedManualTags.map((tag) => (
                    <option key={tag.id} value={tag.id}>
                      {tag.name}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                {t('将删除 {{value1}} 个源标签，素材会保留在「{{value2}}」。', {
                  value1: mergeSources.length,
                  value2: mergeTarget?.name ?? '',
                })}
              </p>
              {mergePrivateSource && (
                <p role="alert">
                  {t('「{{value1}}」是私密标签，请先在私密设置中处理，不能直接合并。', {
                    value1: mergePrivateSource.name,
                  })}
                </p>
              )}
              {mergeError && <p role="alert">{mergeError}</p>}
            </>
          }
          actions={
            <>
              <button type="button" disabled={mergePending} onClick={closeMerge}>
                {t('取消')}
              </button>
              <button
                type="button"
                data-intent="danger"
                disabled={mergeBlocked || mergePending}
                onClick={() => void submitMerge()}
              >
                {mergePending ? t('正在合并…') : t('合并')}
              </button>
            </>
          }
          onCancel={closeMerge}
        />
      )}
    </section>
  );
}

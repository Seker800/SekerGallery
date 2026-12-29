import { t } from '../../i18n';
export interface EagleTagIndex {
  normalizedName: string;
  compactName: string;
  fullPinyin: string;
  pinyinInitials: string;
  section: string;
  sortKey: string;
}
export interface EagleTagIndexSource {
  name: string;
  pinyin: string;
  pinyinInitials: string;
}
export interface EagleTagSearchSource extends EagleTagIndexSource {
  id: string;
  assetCount: number;
  isStarred?: boolean;
}
const latinCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const HAN_CHARACTER = /^\p{Script=Han}$/u;
const LATIN_INITIAL = /^[a-z]$/i;
const DIGIT_INITIAL = /^\d$/;
export function normalizeEagleTagSearchText(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase();
}
export function createEagleTagIndex(source: EagleTagIndexSource): EagleTagIndex {
  const normalizedName = normalizeEagleTagSearchText(source.name);
  const compactName = normalizedName.replace(/\s+/g, '');
  const fullPinyin = normalizeEagleTagSearchText(source.pinyin).replace(/\s+/g, '');
  const pinyinInitials = normalizeEagleTagSearchText(source.pinyinInitials).replace(/\s+/g, '');
  const firstCharacter = Array.from(normalizedName)[0] ?? '';
  let section = t('其他');
  if (LATIN_INITIAL.test(firstCharacter)) section = firstCharacter.toUpperCase();
  else if (DIGIT_INITIAL.test(firstCharacter)) section = '0–9';
  else if (HAN_CHARACTER.test(firstCharacter)) {
    const initial = fullPinyin.charAt(0);
    if (initial) section = initial.toUpperCase();
  }
  return {
    normalizedName,
    compactName,
    fullPinyin,
    pinyinInitials,
    section,
    sortKey: fullPinyin || compactName,
  };
}
export function createLibraryTagMatcher(query: string) {
  const normalizedQuery = normalizeEagleTagSearchText(query).replace(/\s+/g, '');
  return (index: EagleTagIndex) => getEagleTagMatchRank(index, normalizedQuery);
}
function getEagleTagMatchRank(index: EagleTagIndex, normalizedQuery: string): number | null {
  if (!normalizedQuery) return 0;
  if (index.compactName === normalizedQuery) return 0;
  if (index.compactName.startsWith(normalizedQuery)) return 1;
  if (index.fullPinyin === normalizedQuery || index.pinyinInitials === normalizedQuery) return 2;
  if (
    index.fullPinyin.startsWith(normalizedQuery) ||
    index.pinyinInitials.startsWith(normalizedQuery)
  ) {
    return 3;
  }
  if (index.compactName.includes(normalizedQuery)) return 4;
  if (
    index.fullPinyin.includes(normalizedQuery) ||
    index.pinyinInitials.includes(normalizedQuery)
  ) {
    return 5;
  }
  return null;
}
/** Build the stable order once. A query only partitions it by match rank,
 * then by selection, preserving the popularity and name order within ties. */
export function indexLibraryTags<T extends EagleTagSearchSource>(tags: readonly T[]) {
  return tags
    .map((tag) => ({ tag, index: createEagleTagIndex(tag) }))
    .sort(
      (left, right) =>
        Number(Boolean(right.tag.isStarred)) - Number(Boolean(left.tag.isStarred)) ||
        right.tag.assetCount - left.tag.assetCount ||
        compareEagleTagIndexes(left.index, right.index),
    );
}
export function searchLibraryTags<T extends EagleTagSearchSource>(
  entries: { tag: T; index: EagleTagIndex }[],
  query: string,
  selectedTagIds: readonly string[] = [],
) {
  if (!query.trim() && !selectedTagIds.length) return entries;
  const rank = createLibraryTagMatcher(query);
  const selected = selectedTagIds.length ? new Set(selectedTagIds) : null;
  const groups: (typeof entries)[] = [];
  for (const entry of entries) {
    const match = rank(entry.index);
    if (match === null) continue;
    const group = selected ? match * 2 + (selected.has(entry.tag.id) ? 0 : 1) : match;
    (groups[group] ??= []).push(entry);
  }
  return groups.flat();
}
export function compareEagleTagIndexes(left: EagleTagIndex, right: EagleTagIndex): number {
  return (
    latinCollator.compare(left.sortKey, right.sortKey) ||
    latinCollator.compare(left.normalizedName, right.normalizedName)
  );
}
export function compareEagleTagSections(left: string, right: string): number {
  if (left === right) return 0;
  if (left === '0–9') return -1;
  if (right === '0–9') return 1;
  if (left === t('其他')) return 1;
  if (right === t('其他')) return -1;
  return latinCollator.compare(left, right);
}

import { describe, expect, it } from 'vitest';
import {
  normalizeEagleTagSearchText,
  indexLibraryTags,
  searchLibraryTags,
} from './eagle-tag-index';

describe('Eagle tag search normalization', () => {
  it('normalizes user data independently from the display locale', () => {
    expect(normalizeEagleTagSearchText('  ＣＡＲ 图像  ')).toBe('car 图像');
    expect(normalizeEagleTagSearchText('灵感')).toBe('灵感');
  });
});

it('partitions by match quality, selection and popularity without rebuilding or mutating the index', () => {
  const tags = [
    ['exact', 'A', 'a'],
    ['popular', 'A10', 'a10'],
    ['selected', 'A12', 'a12'],
    ['star', 'A13', 'a13'],
    ['pinyin', '啊', 'a'],
    ['contains', '海A', 'haia'],
    ['miss', '纸', 'zhi'],
  ].map(([id, name, pinyin]) => ({
    id,
    name,
    pinyin,
    pinyinInitials: pinyin,
    assetCount: id === 'popular' ? 10 : 1,
    isStarred: id === 'star',
  }));
  const entries = indexLibraryTags(tags);
  const ordered = [...entries];
  const results = searchLibraryTags(entries, ' Ａ ', ['selected', 'contains']);
  expect(results.map(({ tag }) => tag.id)).toEqual([
    'exact',
    'selected',
    'star',
    'popular',
    'pinyin',
    'contains',
  ]);
  expect(results.every((item) => entries.includes(item))).toBe(true);
  expect(searchLibraryTags(entries, 'zhi')[0].tag.id).toBe('miss');
  expect(entries).toEqual(ordered);
});

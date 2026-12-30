import { expect, it } from 'vitest';
import { libraryGridPageSize } from './library-grid-page';

it('keeps the first read small and preserves page sizes for anchored and filtered lists', () => {
  expect(libraryGridPageSize('', true)).toBe(40);
  expect(libraryGridPageSize('anchor', false)).toBe(40);
  expect(libraryGridPageSize('previous', false)).toBe(40);
  expect(libraryGridPageSize('next', true)).toBe(100);
});

it('covers a long scroll in the same order on initial load and cursor replay', () => {
  const items = Array.from({ length: 960 }, (_, i) => i);
  const read = () => {
    const pages = [];
    let cursor = '';
    do {
      const start = Number(cursor);
      const page = items.slice(start, start + libraryGridPageSize(cursor, true));
      pages.push(page);
      cursor = start + page.length < items.length ? String(start + page.length) : '';
    } while (cursor);
    return pages;
  };
  const pages = read();
  expect(pages).toHaveLength(11);
  expect(pages.flat()).toEqual(items);
  expect(read()).toEqual(pages);
});

import { afterEach, expect, it } from 'vitest';
import {
  getPhotoTimelineMonth,
  getPhotoTimelineDay,
  createPhotoTimelineSections,
  formatPhotoTimelineDay,
  formatPhotoTimelineMonth,
} from './photo-timeline-sections';
import i18next from 'i18next';

const date = { libraryAddedAt: '2026-10-19T00:00:00Z', createdAt: '2026-09-01T00:00:00Z' };
afterEach(async () => {
  await i18next.changeLanguage('zh-CN');
});
it('uses the same canonical month as the rail, with capture and import fallbacks', () => {
  expect(
    getPhotoTimelineMonth(
      { ...date, chronologicalAt: '2024-03-01T00:30:00+08:00' },
      'CAPTURED_AT',
      'UTC',
    ),
  ).toBe('2024-02');
  expect(
    getPhotoTimelineMonth(
      { ...date, photoMetadata: { capturedAt: '2023-02-02T00:00:00Z' } },
      'CAPTURED_AT',
      'UTC',
    ),
  ).toBe('2023-02');
  expect(getPhotoTimelineMonth({ ...date, chronologicalAt: 'invalid' }, 'CAPTURED_AT', 'UTC')).toBe(
    '2026-10',
  );
  expect(getPhotoTimelineMonth({ ...date, libraryAddedAt: 'invalid' }, 'CAPTURED_AT', 'UTC')).toBe(
    '2026-09',
  );
  expect(
    getPhotoTimelineMonth({ libraryAddedAt: 'invalid', createdAt: '' }, 'CAPTURED_AT', 'UTC'),
  ).toBeUndefined();
});
it('groups a near-midnight capture by the requested local day', () => {
  const asset = { ...date, chronologicalAt: '2024-03-01T00:30:00+08:00' };
  expect(getPhotoTimelineDay(asset, 'CAPTURED_AT', 'Asia/Shanghai')).toBe('2024-03-01');
  expect(getPhotoTimelineDay(asset, 'CAPTURED_AT', 'UTC')).toBe('2024-02-29');
  expect(getPhotoTimelineMonth(asset, 'CAPTURED_AT', 'Asia/Shanghai')).toBe('2024-03');
});
it('keeps one stable month key per asset without sorting or fabricating empty months', () => {
  const keys = createPhotoTimelineSections(
    'CAPTURED_AT',
    'UTC',
    'month',
  )([
    { ...date, id: 'one' },
    { ...date, id: 'two' },
    { ...date, id: 'older', chronologicalAt: '2025-01-01T00:00:00Z' },
    { id: 'invalid', libraryAddedAt: '', createdAt: '' },
  ]);
  expect([...keys]).toEqual([
    ['one', '2026-10'],
    ['two', '2026-10'],
    ['older', '2025-01'],
  ]);
});
it('groups by import time when sorting by added time', () => {
  const captured = { ...date, chronologicalAt: '2024-03-01T00:30:00+08:00' };
  expect(getPhotoTimelineMonth(captured, 'ADDED_AT', 'UTC')).toBe('2026-10');
  expect(getPhotoTimelineDay(captured, 'ADDED_AT', 'UTC')).toBe('2026-10-19');
  expect(
    getPhotoTimelineMonth(
      { ...captured, libraryAddedAt: 'invalid', createdAt: '2026-09-01T00:00:00Z' },
      'ADDED_AT',
      'UTC',
    ),
  ).toBe('2026-09');
  expect([
    ...createPhotoTimelineSections(
      'ADDED_AT',
      'UTC',
      'month',
    )([
      { ...captured, id: 'one' },
      { ...captured, id: 'two', chronologicalAt: '2025-01-01T00:00:00Z' },
    ]),
  ]).toEqual([
    ['one', '2026-10'],
    ['two', '2026-10'],
  ]);
});
it('shows the full month and year in the selected display language', async () => {
  await i18next.changeLanguage('zh-CN');
  expect(formatPhotoTimelineMonth('2026-10')).toBe('2026年10月');
  await i18next.changeLanguage('en-US');
  expect(formatPhotoTimelineMonth('2026-10')).toBe('October 2026');
});

it('groups mobile dates by day while retaining canonical timestamps and fallback rules', () => {
  expect(
    getPhotoTimelineDay(
      { ...date, chronologicalAt: '2024-03-01T00:30:00+08:00' },
      'CAPTURED_AT',
      'UTC',
    ),
  ).toBe('2024-02-29');
  expect(
    createPhotoTimelineSections(
      'CAPTURED_AT',
      'UTC',
      'day',
    )([
      { ...date, id: 'one' },
      { ...date, id: 'two', chronologicalAt: '2026-10-18T03:00:00Z' },
    ]),
  ).toEqual(
    new Map([
      ['one', '2026-10-19'],
      ['two', '2026-10-18'],
    ]),
  );
  expect(formatPhotoTimelineDay('2026-10-21')).toContain('21');
});

it('only formats appended or replaced entities and does not retain removed ids', () => {
  let reads = 0;
  const first = {
    ...date,
    id: 'a',
    get chronologicalAt() {
      reads++;
      return '2024-03-01T00:30:00Z';
    },
  };
  const build = createPhotoTimelineSections('CAPTURED_AT', 'UTC', 'day');
  expect(build([first]).get('a')).toBe('2024-03-01');
  expect(build([first, { ...date, id: 'b' }]).size).toBe(2);
  expect(reads).toBe(1);
  expect([...build([{ ...date, id: 'a' }])]).toEqual([['a', '2026-10-19']]);
  expect(
    createPhotoTimelineSections('CAPTURED_AT', 'America/New_York', 'month')([first]).get('a'),
  ).toBe('2024-02');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LibraryMemoryIndex } from './reader-index';
import { residentColorPage, createMemoryColorScorer, resetColorRankingCache } from './reader-color';
import { COLOR_PALETTE_VERSION, paletteColorScore } from '@sekereagle/library-core';

const palette = [{ hex: '#69696a', weight: 1 }];
test('resident color ranking retains ordinary OR members, date tie breaks and both cursor directions', () => {
  const index = new LibraryMemoryIndex('owner', 'PHOTO');
  index.replace(
    '1',
    ['a', 'b', 'c'].map((id, at) => ({
      id,
      ownerId: 'owner',
      libraryMode: 'PHOTO',
      rating: 4,
      mediaRevision: 0,
      libraryAddedAt: new Date(at),
      chronologicalAt: new Date(at),
      colorAnalyses:
        at === 2
          ? []
          : [
              {
                isCurrent: true,
                status: 'COMPLETED',
                assetRevision: 0,
                processorVersion: COLOR_PALETTE_VERSION,
                swatches: palette,
              },
            ],
    })),
  );
  const options = {
    where: { OR: [{ colorMatch: '#777777' }, { rating: 4 }] },
    color: '#777777',
    date: 'chronologicalAt' as const,
    limit: 1,
    offset: 0,
  };
  const first = residentColorPage(index, options);
  assert.deepEqual(
    first.map((row) => row.id),
    ['b', 'a'],
  );
  assert.equal(first[0]!.score, Math.sqrt(37));
  const next = residentColorPage(index, { ...options, after: first[0] });
  assert.deepEqual(
    next.map((row) => row.id),
    ['a', 'c'],
  );
  assert.equal(next[1]!.score, 100);
  assert.deepEqual(
    residentColorPage(index, { ...options, after: { ...next[0]!, newer: true } }).map(
      (row) => row.id,
    ),
    ['b'],
  );
});
test('ranks the resident palette once per revision and reuses it across pages', () => {
  resetColorRankingCache();
  const rows = ['a', 'b', 'c', 'd'].map((id, at) => ({
    id,
    ownerId: 'owner',
    libraryMode: 'PHOTO',
    mediaRevision: 0,
    libraryAddedAt: new Date(at),
    chronologicalAt: new Date(at),
    colorAnalyses: [
      {
        isCurrent: true,
        status: 'COMPLETED',
        assetRevision: 0,
        processorVersion: COLOR_PALETTE_VERSION,
        swatches: palette,
      },
    ],
  }));
  const index = new LibraryMemoryIndex('owner', 'PHOTO');
  index.replace('1', rows);
  const original = index.forEach.bind(index);
  let scans = 0;
  index.forEach = ((...args: Parameters<typeof original>) => {
    scans += 1;
    return original(...args);
  }) as typeof index.forEach;
  const options = {
    where: {},
    color: '#777777',
    date: 'chronologicalAt' as const,
    limit: 1,
    offset: 0,
  };
  const first = residentColorPage(index, options);
  assert.equal(scans, 1);
  const second = residentColorPage(index, { ...options, after: first[0] });
  assert.equal(scans, 1);
  assert.equal(first.length, 2);
  assert.ok(second.length > 0);
  index.replace('2', rows);
  residentColorPage(index, options);
  assert.equal(scans, 2);
  resetColorRankingCache();
});

test('bounded color memoization retains the existing algorithm even with caching disabled', () => {
  for (const bytes of [0, 1, 8192]) {
    const score = createMemoryColorScorer(bytes);
    for (const color of ['#777777', '#ffffff', '#0000ff']) {
      const row = {
        mediaRevision: 0,
        colorAnalyses: [
          {
            isCurrent: true,
            status: 'COMPLETED',
            assetRevision: 0,
            processorVersion: COLOR_PALETTE_VERSION,
            swatches: palette,
          },
        ],
      };
      assert.equal(score(row, color), paletteColorScore(color, palette));
      assert.equal(score(row, color), paletteColorScore(color, palette));
      assert.equal(score({ ...row, mediaRevision: 1 }, color), null);
    }
  }
});

test('identical revisions and color queries never share positions across owners or modes', () => {
  resetColorRankingCache();
  const options = {
    where: {},
    color: '#777777',
    date: 'chronologicalAt' as const,
    limit: 1,
    offset: 0,
  };
  for (const [ownerId, libraryMode] of [
    ['one', 'PHOTO'],
    ['two', 'PHOTO'],
    ['one', 'MATERIAL'],
  ] as const) {
    const index = new LibraryMemoryIndex(ownerId, libraryMode);
    const id = ownerId + libraryMode;
    index.replace('7', [
      { ownerId, libraryMode, id, mediaRevision: 0, libraryAddedAt: 1, chronologicalAt: 1 },
    ]);
    assert.deepEqual(
      residentColorPage(index, options).map((row) => row.id),
      [id],
    );
  }
  resetColorRankingCache();
});

test('color pages seek strict bounds with ties, missing cursors, offsets and reverse traversal', () => {
  resetColorRankingCache();
  const index = new LibraryMemoryIndex('one', 'PHOTO');
  const ids = ['f', 'e', 'd', 'b', 'a'];
  index.replace(
    '5',
    ids.map((id) => ({
      id,
      ownerId: 'one',
      libraryMode: 'PHOTO',
      mediaRevision: 0,
      libraryAddedAt: 1,
      chronologicalAt: 1,
    })),
  );
  for (const id of [...ids, 'c', 'z', '0']) {
    for (const newer of [true, false] as const) {
      const matches = newer ? ids.filter((v) => v > id).reverse() : ids.filter((v) => v < id);
      for (const offset of [0, 1, 3, 7]) {
        const page = residentColorPage(index, {
          where: {},
          color: '#777777',
          date: 'libraryAddedAt',
          limit: 1,
          offset,
          after: { id, score: 100, time: new Date(1).toISOString(), ...(newer ? { newer } : {}) },
        });
        assert.deepEqual(
          page.map((item) => item.id),
          matches.slice(offset, offset + 2),
        );
      }
    }
  }
  resetColorRankingCache();
});

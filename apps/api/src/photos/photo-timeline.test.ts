import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PhotoManagementService } from './photo-management.service';
import { decodeEagleAssetCursor } from '../eagle/eagle-cursor';

function createService(queries: Array<{ text: string; values: unknown[] }>) {
  return new PhotoManagementService({
    $queryRaw: async (query: { text: string; values: unknown[] }) => {
      queries.push(query);
      return [
        { day: '2024-12-15', boundary: new Date('2024-12-16T00:00:00Z'), count: 100n },
        { day: '2024-12-01', boundary: new Date('2024-12-02T00:00:00Z'), count: 23n },
      ];
    },
  } as never);
}

test('timeline aggregates only this owner PHOTO library and hides private rows by default', async () => {
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const service = createService(queries);
  const result = await service.timeline('owner-1', false);
  assert.match(queries[0]!.text, /"chronologicalAt"/);
  assert.match(queries[0]!.text, /"libraryMode" = \$\d+::"LibraryMode"/);
  assert.match(queries[0]!.text, /"ownerId" = \$\d+/);
  assert.match(queries[0]!.text, /"deletedAt" IS NULL/);
  assert.match(queries[0]!.text, /"isPrivate" = false/);
  assert.ok(queries[0]!.values.includes('owner-1'));
  assert.equal(result.months[0]!.month, '2024-12');
  assert.equal(result.months[0]!.count, 123);
  assert.equal(result.total, 123);
  assert.deepEqual(
    result.days.map((day) => [day.date, day.offset]),
    [
      ['2024-12-15', 0],
      ['2024-12-01', 100],
    ],
  );
  const scope = { ownerId: 'owner-1', libraryMode: 'PHOTO' as const };
  const decoded = decodeEagleAssetCursor(result.months[0]!.cursor, scope);
  assert.equal(decoded.libraryAddedAt.toISOString(), '2025-01-01T00:00:00.000Z');
  assert.equal(
    decodeEagleAssetCursor(
      result.months[0]!.cursor,
      scope,
      'CAPTURED_AT',
    ).libraryAddedAt.toISOString(),
    '2025-01-01T00:00:00.000Z',
  );
  assert.throws(() => decodeEagleAssetCursor(result.months[0]!.cursor, scope, 'ADDED_AT'));
  assert.throws(() =>
    decodeEagleAssetCursor(result.months[0]!.cursor, { ownerId: 'owner-2', libraryMode: 'PHOTO' }),
  );
  assert.throws(() =>
    decodeEagleAssetCursor(result.months[0]!.cursor, {
      ownerId: 'owner-1',
      libraryMode: 'MATERIAL',
    }),
  );
  await service.timeline('owner-1', true);
  assert.doesNotMatch(queries[1]!.text, /"isPrivate" = false/);
});

test('added-time timeline groups months by libraryAddedAt and binds the cursor to that order', async () => {
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const service = createService(queries);
  const result = await service.timeline('owner-1', false, 'ADDED_AT');
  assert.match(queries[0]!.text, /"libraryAddedAt"/);
  assert.doesNotMatch(queries[0]!.text, /"chronologicalAt"/);
  const scope = { ownerId: 'owner-1', libraryMode: 'PHOTO' as const };
  const decoded = decodeEagleAssetCursor(result.months[0]!.cursor, scope, 'ADDED_AT');
  assert.equal(decoded.libraryAddedAt.toISOString(), '2025-01-01T00:00:00.000Z');
  assert.throws(() => decodeEagleAssetCursor(result.months[0]!.cursor, scope, 'CAPTURED_AT'));
});

test('monthly cursors retain the local boundary across DST and reject invalid zones before reading', async () => {
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const service = new PhotoManagementService({
    $queryRaw: async (query: { text: string; values: unknown[] }) => {
      queries.push(query);
      return ['2024-03-31', '2024-03-01', '2024-02-29'].map((day) => ({
        day,
        boundary: new Date(day),
        count: 1n,
      }));
    },
  } as never);
  await assert.rejects(service.timeline('owner-1', false, 'CAPTURED_AT', 'Invalid/Zone'));
  assert.equal(queries.length, 0);
  const { months } = await service.timeline('owner-1', false, 'CAPTURED_AT', 'America/New_York');
  assert.equal(queries.length, 1);
  const scope = { ownerId: 'owner-1', libraryMode: 'PHOTO' as const };
  assert.deepEqual(
    months.map(({ cursor, count }) => [
      count,
      decodeEagleAssetCursor(cursor, scope, 'CAPTURED_AT').libraryAddedAt.toISOString(),
    ]),
    [
      [2, '2024-04-01T04:00:00.000Z'],
      [1, '2024-03-01T05:00:00.000Z'],
    ],
  );
  for (const { cursor } of months)
    assert.throws(() => decodeEagleAssetCursor(cursor, { ...scope, ownerId: 'other' }));
});

import { it, expect } from 'vitest';
import { planTagRestoration } from './library-tag-restoration';

it('restores only original links, batching equivalent sets regardless of order', () => {
  const tags = new Map([
    ['a', ['1', '2']],
    ['b', ['2']],
    ['c', ['3']],
    ['d', ['2', '1']],
  ]);
  expect(
    planTagRestoration([...tags.keys()], ['2', '1'], (id) => ({
      manualTags: tags.get(id)!.map((id) => ({ id })),
    })),
  ).toEqual({
    count: 3,
    batches: [
      { assetIds: ['a', 'd'], addTagIds: ['1', '2'] },
      { assetIds: ['b'], addTagIds: ['2'] },
    ],
  });
});
it('does not fabricate an undo for partial or empty snapshots', () => {
  expect(
    planTagRestoration(['a', 'b'], ['1'], (id) =>
      id === 'a' ? { manualTags: [{ id: '1' }] } : undefined,
    ),
  ).toBeNull();
  expect(planTagRestoration(['a'], ['1'], () => ({ manualTags: [] }))).toBeNull();
});

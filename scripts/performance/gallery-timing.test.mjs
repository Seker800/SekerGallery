import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from './gallery-timing.mjs';

test('keeps conditional, failed and successful requests separate and counts strict thresholds', async () => {
  const result = await summarize([
    'gallery_timing list GET 200 0.500',
    'gallery_timing list GET 200 1.000',
    'gallery_timing list GET 200 1.001',
    'gallery_timing list GET 200 0.500',
    'gallery_timing list GET 304 0.003',
    'gallery_timing list GET 503 0.200',
    'gallery_timing list POST 200 0.100',
  ]);
  assert.equal(result.length, 4);
  assert.deepEqual(result[0], {
    request: 'list GET 200',
    count: 4,
    totalMs: 3001,
    over500ms: 2,
    over1s: 1,
    p50Ms: 500,
    p95Ms: 1001,
  });
});
test('ignores non-metric and malformed records', async () => {
  assert.deepEqual(
    await summarize([
      'GET /api/photos/assets?search=private',
      'gallery_timing /private GET 200 1.001',
      'gallery_timing list GET 200 -',
      'prefix gallery_timing list GET 200 1.001',
    ]),
    [],
  );
});

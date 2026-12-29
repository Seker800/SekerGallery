import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { performance } from 'node:perf_hooks';
import { PrismaClient } from '@prisma/client';
import { assertSafeRuntimeTarget } from '../../packages/config/dist/index.js';
import { EagleMediaService } from '../../apps/api/dist/eagle/eagle-media.service.js';
import { observePrismaAdapter } from './database-query-probe.mjs';

assertSafeRuntimeTarget({
  databaseUrl: process.env.DATABASE_URL,
  s3Endpoint: process.env.S3_ENDPOINT,
  s3Bucket: process.env.S3_BUCKET,
});
assert.equal(new URL(process.env.DATABASE_URL).pathname, '/sekereagle_test');

test('gallery scrolling checks each rendition in one scoped query before opening storage', async (t) => {
  let statements = 0,
    reads = 0;
  const db = new PrismaClient({ adapter: observePrismaAdapter(() => statements++) });
  const ownerId = randomUUID();
  const storage = {
    getObject: async (key, { ifNoneMatch }) => {
      assert.ok(key.startsWith('users/' + ownerId + '/assets/'));
      reads++;
      if (ifNoneMatch) throw Object.assign(new Error(), { name: 'NotModified' });
      return { Body: {}, ContentLength: 128 };
    },
  };
  try {
    await db.user.create({
      data: {
        id: ownerId,
        email: ownerId + '@example.invalid',
        passwordHash: 'synthetic-only',
        role: 'USER',
      },
    });
    const rows = Array.from({ length: 48 }, () => ({ assetId: randomUUID(), id: randomUUID() }));
    await db.eagleAsset.createMany({
      data: rows.map(({ assetId }) => ({
        id: assetId,
        ownerId,
        libraryMode: 'PHOTO',
        originalName: 'a.jpg',
        displayName: 'a',
        normalizedDisplayName: 'a',
        mimeType: 'image/jpeg',
        format: 'jpg',
        byteSize: 256,
        originalObjectKey: 'users/' + ownerId + '/assets/' + assetId + '/original.jpg',
        mediaRevision: 1,
      })),
    });
    await db.eagleAssetRendition.createMany({
      data: rows.map(({ id, assetId }) => ({
        id,
        assetId,
        ownerId,
        libraryMode: 'PHOTO',
        status: 'READY',
        kind: 'THUMBNAIL',
        revision: 1,
        storageKey: 'users/' + ownerId + '/assets/' + assetId + '/renditions/1/thumbnail.webp',
        mimeType: 'image/webp',
        byteSize: 128,
      })),
    });
    const service = new EagleMediaService(db, storage, 'PHOTO');
    const times = [];
    for (let round = 0; round < 23; round++) {
      statements = reads = 0;
      const start = performance.now();
      for (let i = 0; i < rows.length; i += 8) {
        const results = await Promise.all(
          rows
            .slice(i, i + 8)
            .map(({ id, assetId }, n) =>
              service.getRendition(ownerId, assetId, id, n === 0 ? 'etag' : undefined),
            ),
        );
        assert.ok(results.every((r, n) => r.desktopCacheEligible && r.notModified === (n === 0)));
      }
      if (round >= 3) times.push(performance.now() - start);
      assert.equal(reads, rows.length);
    }
    times.sort((a, b) => a - b);
    t.diagnostic(
      JSON.stringify({
        images: rows.length,
        statements,
        reads,
        median: (times[9] + times[10]) / 2,
        p95: times[18],
      }),
    );
    assert.equal(statements, rows.length);
    const { id, assetId } = rows[0];
    const denied = async (promise) => {
      const before = reads;
      await assert.rejects(promise, (e) => e.status === 404);
      assert.equal(reads, before);
    };
    await denied(service.getRendition(randomUUID(), assetId, id, undefined, true));
    await denied(service.getRendition(ownerId, rows[1].assetId, id));
    await denied(new EagleMediaService(db, storage, 'MATERIAL').getRendition(ownerId, assetId, id));
    const change = async (data) => db.eagleAsset.update({ where: { id: assetId }, data });
    await change({ isPrivate: true });
    await denied(service.getRendition(ownerId, assetId, id, 'etag'));
    assert.equal(
      (await service.getRendition(ownerId, assetId, id, undefined, true)).desktopCacheEligible,
      false,
    );
    await change({ isPrivate: false, deletedAt: new Date() });
    assert.equal((await service.getRendition(ownerId, assetId, id)).desktopCacheEligible, true);
    await change({ purgeAfter: new Date() });
    await denied(service.getRendition(ownerId, assetId, id, undefined, true));
    await change({ purgeAfter: null, mediaRevision: 2 });
    await denied(service.getRendition(ownerId, assetId, id));
    await change({ mediaRevision: 1 });
    await db.eagleAssetRendition.update({ where: { id }, data: { status: 'PENDING' } });
    await denied(service.getRendition(ownerId, assetId, id));
  } finally {
    await db.eagleAsset.deleteMany({ where: { ownerId } });
    await db.user.deleteMany({ where: { id: ownerId } });
    await db.$disconnect();
  }
});

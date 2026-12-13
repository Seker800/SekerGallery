import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { sameAccount, uploadCapture } from '../src/main/capture-upload';

const identity = { ownerId: 'owner-a', deploymentId: 'a'.repeat(64) };
const auth = { origin: 'http://localhost:8180', cookie: 'session=synthetic', identity };
const session = { id: 'b1234567-1234-4234-8234-123456789abc', partSize: 10 };

it('distinguishes owners on one server and identical IDs on two servers', () => {
  expect(sameAccount(identity, { ...identity })).toBe(true);
  expect(sameAccount(identity, { ...identity, ownerId: 'owner-b' })).toBe(false);
  expect(sameAccount(identity, { ...identity, deploymentId: 'b'.repeat(64) })).toBe(false);
});

it('uploads only to Temporary; storage never receives cookies and finalization can resume', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'desktop-capture-test-'));
  const file = join(temp, 'capture.png');
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(
      Response.json({
        parts: [
          {
            partNumber: 1,
            uploadUrl: auth.origin + '/sekereagle-assets/sample?X-Amz-Signature=fixture',
          },
        ],
      }),
    )
    .mockResolvedValueOnce(new Response(null, { headers: { etag: 'fixture-etag' } }))
    .mockResolvedValueOnce(Response.json({ status: 'ASSEMBLED' }))
    .mockResolvedValueOnce(Response.json({ status: 'COMPLETED', eagleAssetId: 'published-asset' }));
  vi.stubGlobal('fetch', fetch);
  try {
    await writeFile(file, 'sample');
    const item = { originalName: 'Screenshot.png', mimeType: 'image/png' as const };
    const save = vi.fn(async () => {});
    await expect(uploadCapture(file, item, auth, save)).resolves.toBe('pending');
    expect(save).toHaveBeenCalledWith(session);
    const calls = fetch.mock.calls.map(([url, init]) => ({
      path: new URL(url instanceof Request ? url.url : url).pathname,
      init,
    }));
    expect(calls[0]?.path).toBe('/api/temporary/uploads');
    expect(calls[1]?.path).toBe(`/api/temporary/uploads/${session.id}/parts`);
    expect(calls[2]?.init?.headers).toBeUndefined();
    expect(calls[2]?.init?.redirect).toBe('error');
    expect(calls[3]?.path).toBe(`/api/temporary/uploads/${session.id}/complete`);
    await expect(uploadCapture(file, { ...item, session }, auth, save)).resolves.toEqual({
      assetId: 'published-asset',
    });
    expect(fetch).toHaveBeenCalledTimes(5);
  } finally {
    vi.unstubAllGlobals();
    await rm(temp, { recursive: true, force: true });
  }
});

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { CaptureLocalSession } from '../src/main/capture-local-session';
import { connectionSettingsForServerUrl } from '../src/main/connection-config';
import { captureMediaResponse } from '../src/main/capture-media-response';
import { CaptureQueue } from '../src/main/capture-queue';
import { uploadCapture } from '../src/main/capture-upload';

vi.mock(import('../src/main/capture-upload'), async (original) => ({
  ...(await original()),
  uploadCapture: vi.fn(),
}));

const identity = { deploymentId: 'deployment', ownerId: 'owner' };

it('shows only finished files for the current account, including after an offline restart', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'capture-workspace-'));
  const queue = new CaptureQueue(
    dir,
    async () => null,
    () => {},
  );
  const restart = new CaptureQueue(
    dir,
    async () => null,
    () => {},
  );
  try {
    const shot = await queue.create({ identity }, 'image/png');
    await shot.append(Buffer.of(1, 2, 3));
    expect(await queue.listLocal(identity)).toEqual([]);
    await shot.finish();
    const [item] = await restart.listLocal(identity);
    expect(item).toMatchObject({ mimeType: 'image/png', assetId: null });
    const source = await restart.localSource(identity, item!.id);
    expect(await readFile(source!.filename)).toEqual(Buffer.of(1, 2, 3));
    expect(await restart.listLocal({ ...identity, ownerId: 'other' })).toEqual([]);
    expect(await restart.localSource({ ...identity, deploymentId: 'other' }, item!.id)).toBeNull();
    expect(await restart.localSource(identity, '../secret')).toBeNull();
  } finally {
    queue.stop();
    restart.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

it('retains the published original across an offline restart until explicitly removed', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'capture-workspace-'));
  const assetId = '00000000-0000-4000-8000-000000000012';
  const queue = new CaptureQueue(
    dir,
    async () => ({ identity, origin: 'http://localhost', cookie: 'test' }),
    () => {},
  );
  vi.mocked(uploadCapture).mockResolvedValue({ assetId });
  try {
    const movie = await queue.create({ identity }, 'video/mp4');
    await movie.append(Buffer.of(1));
    await movie.finish();
    await vi.waitFor(async () =>
      expect(await queue.listLocal(identity)).toMatchObject([{ assetId }]),
    );
    const [item] = await queue.listLocal(identity);
    const published = await queue.publishedSources(identity, [assetId, item!.id]);
    expect([...published.keys()]).toEqual([assetId]);
    expect(published.get(assetId)?.isCurrent()).toBe(true);
    for (const other of [
      { ...identity, ownerId: 'other' },
      { ...identity, deploymentId: 'other' },
    ]) {
      expect((await queue.publishedSources(other, [assetId])).size).toBe(0);
    }
    await queue.acknowledgePublished(identity, [{ id: item!.id, assetId: 'wrong' }]);
    expect(await queue.listLocal(identity)).toMatchObject([{ acknowledged: false }]);
    await queue.acknowledgePublished(identity, [{ id: item!.id, assetId }]);
    const offline = new CaptureQueue(
      dir,
      async () => null,
      () => {},
    );
    try {
      expect(await offline.listLocal(identity)).toMatchObject([{ assetId, acknowledged: true }]);
      const source = await offline.localSource(identity, item!.id);
      const restored = (await offline.publishedSources(identity, [assetId])).get(assetId);
      expect(restored?.filename).toBe(source!.filename);
      expect(source?.canStillRead({ ...identity, ownerId: 'other' })).toBe(false);
      expect(await readFile(source!.filename)).toEqual(Buffer.of(1));
      expect(await offline.removeLocalCopy({ ...identity, ownerId: 'other' }, item!.id)).toBe(
        false,
      );
      expect(await offline.removeLocalCopy(identity, item!.id)).toBe(true);
      expect(restored?.isCurrent()).toBe(false);
      expect(source?.canStillRead(identity)).toBe(false);
      expect((await offline.publishedSources(identity, [assetId])).size).toBe(0);
      expect(await offline.listLocal(identity)).toEqual([]);
    } finally {
      offline.stop();
    }
  } finally {
    queue.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

it('keeps unassigned captures available only in the device workspace', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'capture-workspace-'));
  const queue = new CaptureQueue(
    dir,
    async () => null,
    () => {},
  );
  try {
    const shot = await queue.create({ pending: { origin: 'http://localhost' } }, 'image/png');
    await shot.append(Buffer.of(1));
    await shot.finish();
    expect(await queue.listLocal(identity)).toEqual([]);
    const [item] = await queue.listLocal(null, true);
    expect(item).toMatchObject({ assetId: null, localOnly: true });
    expect(await queue.localSource(identity, item!.id)).toBeNull();
    expect(await queue.localSource(null, item!.id, true)).not.toBeNull();
  } finally {
    queue.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

it('restores only the verified deployment and matching browser credentials after restart', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'capture-workspace-'));
  const filename = path.join(dir, 'account.json');
  const account = { ...identity, deploymentId: 'a'.repeat(64) };
  const origin = 'http://localhost';
  try {
    await new CaptureLocalSession(filename).remember(origin, account, 'access', 'refresh');
    const restored = new CaptureLocalSession(filename);
    const settings = {
      ...connectionSettingsForServerUrl(origin),
      deploymentId: account.deploymentId,
    };
    expect(await restored.offlineOrigin(settings)).toBe(origin);
    expect(await restored.offlineOrigin({ ...settings, deploymentId: null })).toBeNull();
    expect(
      await restored.offlineOrigin({ ...settings, localUrl: 'http://localhost:9001' }),
    ).toBeNull();
    expect(await restored.resolve(origin, 'access', 'refresh')).toEqual(account);
    expect(await restored.resolve(origin, null, 'refresh')).toEqual(account);
    expect(await restored.resolve(origin, 'changed', 'refresh')).toBeNull();
    expect(await restored.resolve(origin, null, null)).toBeNull();
    expect(await restored.resolve('http://localhost:9001', 'access', 'refresh')).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('streams only the requested video range and rejects a range beyond the file', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'capture-workspace-'));
  const filename = path.join(dir, 'recording.mp4');
  const source = { filename, mimeType: 'video/mp4' };
  const bytes = (range: string) => new Request('http://localhost', { headers: { range } });
  try {
    await writeFile(filename, '0123456789');
    const response = await captureMediaResponse(bytes('bytes=2-5'), source);
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await response.text()).toBe('2345');
    const invalid = await captureMediaResponse(bytes('bytes=100-'), source);
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get('content-range')).toBe('bytes */10');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

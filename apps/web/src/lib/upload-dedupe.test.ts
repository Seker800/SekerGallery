import { expect, it, vi } from 'vitest';
import { UploadDedupeChecker } from './upload-dedupe';
import type { EagleUploadContentCheckItem } from './eagle-api';

const file = (name: string, size = 4) =>
  new File([new Uint8Array(size)], name, { type: 'image/jpeg' });

it('hashes and checks nearby files in one batch request', async () => {
  const batch = vi.fn(async (items: EagleUploadContentCheckItem[]) =>
    items.map(() => ({ exists: false, privateMatch: false })),
  );
  const checker = new UploadDedupeChecker(batch, async () => 'a'.repeat(64));
  const [first, second] = await Promise.all([
    checker.check(file('a.jpg')),
    checker.check(file('b.jpg')),
  ]);
  expect(batch).toHaveBeenCalledOnce();
  expect(batch.mock.calls[0]![0]).toEqual([
    { contentSha256: 'a'.repeat(64), size: 4 },
    { contentSha256: 'a'.repeat(64), size: 4 },
  ]);
  expect(first).toEqual({ sha256: 'a'.repeat(64), exists: false, privateMatch: false });
  expect(second).toEqual({ sha256: 'a'.repeat(64), exists: false, privateMatch: false });
});

it('hashes up to four files at once so upload slots stay busy', async () => {
  let active = 0;
  let peak = 0;
  let open = false;
  const waiting: Array<() => void> = [];
  const checker = new UploadDedupeChecker(
    async (items) => items.map(() => ({ exists: false, privateMatch: false })),
    async () => {
      active += 1;
      peak = Math.max(peak, active);
      if (!open) await new Promise<void>((resolve) => waiting.push(resolve));
      active -= 1;
      return 'a'.repeat(64);
    },
  );
  const checks = Array.from({ length: 5 }, (_, index) => checker.check(file(`p${index}.jpg`)));
  await vi.waitFor(() => expect(active).toBe(4));
  expect(peak).toBe(4);
  open = true;
  waiting.splice(0).forEach((resolve) => resolve());
  await Promise.all(checks);
});

it('fails open when the browser cannot hash the file', async () => {
  const checker = new UploadDedupeChecker(
    async () => [{ exists: true, privateMatch: false }],
    async () => {
      throw new Error('crypto unavailable');
    },
  );
  expect(await checker.check(file('e.jpg'))).toEqual({
    sha256: null,
    exists: false,
    privateMatch: false,
  });
});

it('fails open so the server-side publication check remains authoritative', async () => {
  const checker = new UploadDedupeChecker(
    async () => {
      throw new Error('network down');
    },
    async () => 'b'.repeat(64),
  );
  expect(await checker.check(file('c.jpg'))).toEqual({
    sha256: 'b'.repeat(64),
    exists: false,
    privateMatch: false,
  });
});

it('stops hashing when the browser session is aborted', async () => {
  const controller = new AbortController();
  const checker = new UploadDedupeChecker(
    async () => [{ exists: false, privateMatch: false }],
    async () => 'c'.repeat(64),
  );
  const pending = checker.check(file('d.jpg'), controller.signal);
  controller.abort(new DOMException('cancelled', 'AbortError'));
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
});

it('passes through the private duplicate hint', async () => {
  const checker = new UploadDedupeChecker(
    async () => [{ exists: true, privateMatch: true }],
    async () => 'e'.repeat(64),
  );
  expect(await checker.check(file('private.jpg'))).toEqual({
    sha256: 'e'.repeat(64),
    exists: true,
    privateMatch: true,
  });
});

it.each(['NotReadableError', 'NotFoundError', 'NotAllowedError', 'SecurityError'])(
  'stops before upload on %s while leaving crypto failures recoverable',
  async (name) => {
    const batch = vi.fn();
    const checker = new UploadDedupeChecker(batch, async () => {
      throw new DOMException('private pathname', name);
    });
    await expect(checker.check(file('x.png'))).rejects.toThrow(
      /无法读取原文件|Cannot read the original file/,
    );
    expect(batch).not.toHaveBeenCalled();
  },
);

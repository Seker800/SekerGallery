import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { makeEagleAsset } from '../../test/eagle-fixtures';
import type { PreviewImage } from '../media/image-preview/useImagePreviewState';
import { useEaglePreviewNavigation } from './useEaglePreviewNavigation';

const image = (assetId: string) => ({ assetId, src: assetId, alt: assetId });
it('skips closed viewers and reuses the filtered order until the source changes', () => {
  const assets = ['a', 'video', 'missing', 'b', 'c'].map((id) =>
    makeEagleAsset({ id, mimeType: id === 'video' ? 'video/mp4' : 'image/jpeg' }),
  );
  const resolve = vi.fn((id: string) => (id === 'missing' ? null : 'local/' + id));
  const onChange = vi.fn();
  const { result, rerender } = renderHook(
    ({ current, rows }: { current: PreviewImage | null; rows: typeof assets }) =>
      useEaglePreviewNavigation(rows, current, onChange, resolve),
    { initialProps: { current: null as PreviewImage | null, rows: assets } },
  );
  expect(resolve).not.toHaveBeenCalled();
  rerender({ current: image('a'), rows: assets });
  expect(result.current?.previous).toBeUndefined();
  expect(result.current?.position).toEqual({ current: 1, total: 3 });
  resolve.mockClear();
  result.current?.next?.();
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ assetId: 'b', src: 'local/b' }));
  rerender({ current: image('b'), rows: assets });
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(result.current?.position.current).toBe(2);
  rerender({ current: image('b'), rows: assets.slice(0, 4) });
  expect(result.current?.next).toBeUndefined();
  expect(result.current?.position.total).toBe(2);
  rerender({ current: image('b'), rows: [] });
  expect(result.current).toBeUndefined();
});

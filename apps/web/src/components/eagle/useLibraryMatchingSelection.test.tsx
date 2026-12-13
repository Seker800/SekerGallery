import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { LibraryWorkspaceProvider } from '../../lib/library-workspace';
import { makeEagleAsset } from '../../test/eagle-fixtures';
import { createEmptyEagleQuickFilterState } from './eagle-quick-filter-state';
import { useEagleSelectionController } from './useEagleSelectionController';
import { useLibraryMatchingSelection } from './useLibraryMatchingSelection';

afterEach(() => vi.unstubAllGlobals());

function mountSelection() {
  const client = new QueryClient();
  const quickFilters = createEmptyEagleQuickFilterState();
  const assetsById = new Map([['a', makeEagleAsset({ id: 'a', rowVersion: 5 })]]);
  return renderHook(
    (search: string) => {
      const selection = useEagleSelectionController();
      return {
        selection,
        ...useLibraryMatchingSelection({
          selection,
          assetFilters: { search },
          libraryView: 'ACTIVE',
          quickFilters,
          assetsById,
          selectedAsset: { id: 'a', rowVersion: 6 },
        }),
      };
    },
    {
      initialProps: 'first',
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <LibraryWorkspaceProvider ownerId="owner" libraryMode="PHOTO">
            {children}
          </LibraryWorkspaceProvider>
        </QueryClientProvider>
      ),
    },
  );
}
const page = (id: string, nextCursor: string | null) =>
  Response.json({ items: [{ assetId: id, rowVersion: 3 }], nextCursor });

it('keeps unloaded versions across pages and prefers newer inspector facts', async () => {
  const fetchPage = vi
    .fn()
    .mockResolvedValueOnce(page('a', 'more'))
    .mockResolvedValueOnce(page('b', null));
  vi.stubGlobal('fetch', fetchPage);
  const hook = mountSelection();
  await act(() => hook.result.current.resolveAllMatching());
  expect(fetchPage).toHaveBeenCalledTimes(2);
  expect(hook.result.current.selectedAssetVersions).toEqual([
    { assetId: 'a', rowVersion: 6 },
    { assetId: 'b', rowVersion: 3 },
  ]);
  act(() => hook.result.current.selection.clear());
  act(() => hook.result.current.selection.selectAll(['b']));
  expect(hook.result.current.selectedAssetVersions).toEqual([]);
  hook.unmount();
});

it('discards a late page after a search change without requesting the next cursor', async () => {
  let finish!: (value: Response) => void;
  const fetchPage = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  vi.stubGlobal('fetch', fetchPage);
  const hook = mountSelection();
  let pending!: Promise<void>;
  act(() => {
    pending = hook.result.current.resolveAllMatching();
  });
  hook.rerender('second');
  await act(async () => {
    finish(page('old', 'more'));
    await pending;
  });
  expect(fetchPage).toHaveBeenCalledOnce();
  expect(hook.result.current.selection.selectedAssetIds).toEqual([]);
  expect(hook.result.current.selectionError).toBeNull();
  expect(hook.result.current.resolvingSelection).toBeNull();
  hook.unmount();
});

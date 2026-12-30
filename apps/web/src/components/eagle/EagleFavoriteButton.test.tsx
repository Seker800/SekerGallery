import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { EagleFavoriteButton, setLibraryFavorite } from './EagleFavoriteButton';
import { createEagleQueryKeys } from './eagle-query-keys';
import type { EagleAssetListItem } from '../../lib/eagle-api';

const api = vi.hoisted(() => ({
  listEagleManualTags: vi.fn(),
  createEagleManualTag: vi.fn(),
  getEaglePrivacySettings: vi.fn(),
  batchChangeEagleManualTags: vi.fn(),
}));
vi.mock('../../lib/library-workspace', () => ({
  useLibraryWorkspace: () => ({ api, ownerId: 'owner', libraryMode: 'PHOTO' }),
}));
beforeEach(() => {
  vi.resetAllMocks();
  api.listEagleManualTags.mockResolvedValue([{ id: 'favorite', name: '收藏' }]);
  api.getEaglePrivacySettings.mockResolvedValue({ tagIds: [] });
  api.batchChangeEagleManualTags.mockResolvedValue({});
});
const assets = [
  {
    id: 'one',
    manualTags: [
      { id: 'favorite', name: '收藏' },
      { id: 'other', name: '旅行' },
    ],
  },
  { id: 'two', manualTags: [] },
] as unknown as EagleAssetListItem[];
function show(items = assets, client = new QueryClient()) {
  render(
    <QueryClientProvider client={client}>
      <EagleFavoriteButton assets={items} role="menuitem" />
    </QueryClientProvider>,
  );
}
it('reuses only the current library system tag and still checks live privacy before writing', async () => {
  const client = new QueryClient();
  const cached = { id: 'cached', name: '收藏', systemKey: 'FAVORITE' };
  client.setQueryData(createEagleQueryKeys('owner', 'PHOTO').manualTags, [cached]);
  api.getEaglePrivacySettings.mockResolvedValueOnce({ tagIds: [cached.id] });
  show(assets, client);
  fireEvent.click(screen.getByRole('menuitem', { name: '收藏' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('私密');
  expect(api.batchChangeEagleManualTags).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('menuitem', { name: '收藏' }));
  await screen.findByRole('menuitem', { name: '已收藏' });
  expect(api.listEagleManualTags).not.toHaveBeenCalled();
  expect(api.getEaglePrivacySettings).toHaveBeenCalledTimes(2);
  expect(api.batchChangeEagleManualTags).toHaveBeenCalledWith(
    expect.objectContaining({ addTagIds: ['cached'] }),
  );
});
it('looks up a missing favorite even when another account or mode already has it', async () => {
  const client = new QueryClient();
  const cached = [{ id: 'wrong', name: '收藏', systemKey: 'FAVORITE' }];
  client.setQueryData(createEagleQueryKeys('other', 'PHOTO').manualTags, cached);
  client.setQueryData(createEagleQueryKeys('owner', 'MATERIAL').manualTags, cached);
  client.setQueryData(createEagleQueryKeys('owner', 'PHOTO').manualTags, []);
  show(assets, client);
  fireEvent.click(screen.getByRole('menuitem', { name: '收藏' }));
  await screen.findByRole('menuitem', { name: '已收藏' });
  expect(api.listEagleManualTags).toHaveBeenCalledOnce();
  expect(api.batchChangeEagleManualTags).toHaveBeenCalledWith(
    expect.objectContaining({ addTagIds: ['favorite'] }),
  );
});
it('favorites a mixed selection and removes only the favorite tag on the second click', async () => {
  show();
  fireEvent.click(screen.getByRole('menuitem', { name: '收藏' }));
  const remove = await screen.findByRole('menuitem', { name: '已收藏' });
  await waitFor(() => expect(remove).not.toBeDisabled());
  expect(api.batchChangeEagleManualTags).toHaveBeenLastCalledWith({
    assetIds: ['one', 'two'],
    addTagIds: ['favorite'],
    removeTagIds: [],
  });
  fireEvent.click(remove);
  await screen.findByRole('menuitem', { name: '收藏' });
  expect(api.batchChangeEagleManualTags).toHaveBeenLastCalledWith({
    assetIds: ['one', 'two'],
    addTagIds: [],
    removeTagIds: ['favorite'],
  });
});
it('keeps the current state on failure and permits retry', async () => {
  api.batchChangeEagleManualTags.mockRejectedValueOnce(new Error('offline'));
  show();
  fireEvent.click(screen.getByRole('menuitem', { name: '收藏' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('offline');
  expect(screen.getByRole('menuitem', { name: '收藏' })).not.toBeDisabled();
  fireEvent.click(screen.getByRole('menuitem', { name: '收藏' }));
  await screen.findByRole('menuitem', { name: '已收藏' });
});
it('reuses the winner when another client creates the same tag concurrently', async () => {
  api.listEagleManualTags.mockResolvedValueOnce([]);
  api.createEagleManualTag.mockRejectedValueOnce(
    Object.assign(new Error('exists'), { status: 409 }),
  );
  await setLibraryFavorite(api, ['one'], true);
  expect(api.batchChangeEagleManualTags).toHaveBeenCalledOnce();
});
it('does not create a tag while removing or attach a private tag', async () => {
  api.listEagleManualTags.mockResolvedValueOnce([]);
  await setLibraryFavorite(api, ['one'], false);
  expect(api.createEagleManualTag).not.toHaveBeenCalled();
  api.getEaglePrivacySettings.mockResolvedValue({ tagIds: ['favorite'] });
  await expect(setLibraryFavorite(api, ['one'], true)).rejects.toThrow('私密');
  expect(api.batchChangeEagleManualTags).not.toHaveBeenCalled();
});

it('previews one favorite immediately, ignores double clicks and rolls back a rejected receipt', async () => {
  const client = new QueryClient();
  const { observeAcceptedOperation } = await import('../../lib/accepted-operation');
  const { getEagleWorkspaceCache } = await import('./eagle-workspace-cache');
  const operations = getEagleWorkspaceCache(client, 'owner', 'PHOTO').operations;
  const receipt = {
    id: 'command',
    kind: 'METADATA_COMMAND',
    commandType: 'ASSET_TAGS',
    libraryMode: 'PHOTO',
    total: 1,
    queued: 1,
    running: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    state: 'QUEUED',
    errors: [],
  };
  api.batchChangeEagleManualTags.mockImplementationOnce(async () => {
    observeAcceptedOperation(client, 'owner', 'PHOTO', receipt, ['two']);
    return receipt;
  });
  show([assets[1]!], client);
  const button = screen.getByRole('menuitem');
  fireEvent.click(button);
  expect(button).toHaveAttribute('aria-pressed', 'true');
  expect(button).toHaveAttribute('aria-busy', 'true');
  await waitFor(() => expect(operations.get('command')?.noticeAction).toBe('favorite'));
  fireEvent.click(button);
  expect(button).toBeDisabled();
  expect(api.batchChangeEagleManualTags).toHaveBeenCalledTimes(1);
  act(() => operations.reject('command', 'rejected'));
  expect(button).toHaveAttribute('aria-pressed', 'false');
  expect(button).not.toBeDisabled();
  client.clear();
});

it('restores the heart when removing a single favorite is refused', async () => {
  api.batchChangeEagleManualTags.mockRejectedValueOnce(new Error('offline'));
  show([assets[0]!]);
  const button = screen.getByRole('menuitem');
  fireEvent.click(button);
  expect(button).toHaveAttribute('aria-pressed', 'false');
  await screen.findByRole('alert');
  expect(button).toHaveAttribute('aria-pressed', 'true');
  expect(button).not.toBeDisabled();
});

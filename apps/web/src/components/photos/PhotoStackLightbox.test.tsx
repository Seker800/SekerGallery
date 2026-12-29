import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { EagleAssetListItem, EaglePhotoStack } from '../../lib/eagle-api';
import { getEagleWorkspaceCache } from '../eagle/eagle-workspace-cache';
import { PhotoStackLightbox } from './PhotoStackLightbox';
const { fetchAsset, changeGroup } = vi.hoisted(() => ({
  fetchAsset: vi.fn(),
  changeGroup: vi.fn(),
}));
vi.mock('../../lib/library-workspace', () => ({
  useLibraryWorkspace: () => ({
    ownerId: 'owner',
    libraryMode: 'PHOTO',
    api: { getEagleAsset: fetchAsset },
  }),
}));
vi.mock('../../lib/photo-management-api', () => ({ updatePhotoGroup: changeGroup }));
vi.mock('openseadragon', () => ({ default: () => ({ addHandler() {}, destroy() {}, open() {} }) }));
const cover = {
  id: 'a',
  libraryMode: 'PHOTO',
  displayName: 'First',
  originalName: 'first.jpg',
  mimeType: 'image/jpeg',
  format: 'jpeg',
  width: 1000,
  height: 800,
  mediaRevision: 1,
  lifecycleStatus: 'READY',
  renditions: [
    {
      id: 'thumb-a',
      kind: 'THUMBNAIL',
      revision: 1,
      width: 240,
      height: 192,
      mimeType: 'image/jpeg',
    },
  ],
  manualTags: [],
} as unknown as EagleAssetListItem;
const second = {
  ...cover,
  id: 'b',
  displayName: 'Second',
  renditions: [{ ...cover.renditions[0]!, id: 'thumb-b' }],
};
const stack: EaglePhotoStack = {
  id: 'stack',
  bestAssetId: 'a',
  bestSelectedByUser: false,
  hasEditedMember: false,
  assetIds: ['a', 'b'],
  cover,
};
beforeEach(() => {
  fetchAsset.mockReset().mockResolvedValue(second);
  changeGroup.mockReset().mockResolvedValue({});
});
function setup() {
  const onEdit = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PhotoStackLightbox stack={stack} onClose={vi.fn()} onEdit={onEdit} />
    </QueryClientProvider>,
  );
  return { onEdit };
}
it('uses the same image viewer with a filmstrip, selects a member and edits or sets that member as cover', async () => {
  const { onEdit } = setup();
  expect(screen.getByTestId('eagle-image-viewer')).toBeInTheDocument();
  const first = screen.getByRole('button', { name: '查看第 1 张照片' });
  const secondButton = screen.getByRole('button', { name: '查看第 2 张照片' });
  expect(first).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(secondButton);
  await screen.findByRole('dialog', { name: 'Second' });
  expect(secondButton).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: '编辑照片' }));
  expect(onEdit).toHaveBeenCalledWith(second);
  fireEvent.click(screen.getByLabelText('照片组', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: '设为主图' }));
  await waitFor(() => expect(changeGroup).toHaveBeenCalledWith('stack', { bestAssetId: 'b' }));
});
it('exposes member loading errors without editing the cover as a substitute', async () => {
  fetchAsset.mockRejectedValue(new Error('member unavailable'));
  const { onEdit } = setup();
  fireEvent.click(screen.getByRole('button', { name: '查看第 2 张照片' }));
  await waitFor(() =>
    expect(
      screen.getAllByRole('alert').some((el) => el.textContent?.includes('member unavailable')),
    ).toBe(true),
  );
  expect(screen.queryByRole('button', { name: '编辑照片' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '下载原图' })).not.toBeInTheDocument();
  expect(onEdit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('照片组', { selector: 'summary' }));
  expect(screen.getByRole('button', { name: '设为主图' })).toBeDisabled();
});
it('navigates thumbnails by keyboard without advancing twice and uses current derived thumbnails', async () => {
  setup();
  const first = screen.getByRole('button', { name: '查看第 1 张照片' });
  const next = screen.getByRole('button', { name: '查看第 2 张照片' });
  first.focus();
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  await screen.findByRole('dialog', { name: 'Second' });
  expect(next).toHaveFocus();
  expect(next).toHaveAttribute('aria-pressed', 'true');
  expect(first.querySelector('img')).toHaveAttribute(
    'src',
    '/api/photos/assets/a/renditions/thumb-a',
  );
  expect(next.querySelector('img')).toHaveAttribute(
    'src',
    '/api/photos/assets/b/renditions/thumb-b',
  );
  fireEvent.keyDown(next, { key: 'Home' });
  expect(first).toHaveAttribute('aria-pressed', 'true');
});

it('offers whole-group selection and tagging from the viewer', () => {
  const onSelectStack = vi.fn();
  const onTagStack = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PhotoStackLightbox
        stack={stack}
        onClose={vi.fn()}
        onSelectStack={onSelectStack}
        onTagStack={onTagStack}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByLabelText('照片组', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: '选择整组' }));
  fireEvent.click(screen.getByRole('button', { name: '为整组添加标签' }));
  expect(onSelectStack).toHaveBeenCalledWith(['a', 'b']);
  expect(onTagStack).toHaveBeenCalledWith(['a', 'b']);
});

it('reports a dismissed group so the page can offer undo', async () => {
  const onUngrouped = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PhotoStackLightbox stack={stack} onClose={vi.fn()} onUngrouped={onUngrouped} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByLabelText('照片组', { selector: 'summary' }));
  const dismiss = screen.getByRole('button', { name: '取消分组' });
  expect(dismiss).toHaveTextContent('取消分组');
  expect(screen.getByRole('group', { name: '照片组' })).toContainElement(dismiss);
  fireEvent.click(dismiss);
  await waitFor(() => expect(onUngrouped).toHaveBeenCalledWith(stack));
});

it('downloads the displayed group member from its original photo route', async () => {
  setup();
  fireEvent.click(screen.getByRole('button', { name: '查看第 2 张照片' }));
  await screen.findByRole('dialog', { name: 'Second' });
  const download = screen.getByRole('button', { name: '下载原图' });
  expect(screen.getByRole('group', { name: '编辑与导出' })).toContainElement(download);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    fireEvent.click(download);
    expect(click.mock.contexts[0]).toHaveAttribute('href', '/api/photos/assets/b/original');
    await waitFor(() => expect(download).toBeEnabled());
  } finally {
    click.mockRestore();
  }
});

it('closes the group menu before the viewer on Escape', () => {
  setup();
  const trigger = screen.getByLabelText('照片组', { selector: 'summary' });
  fireEvent.click(trigger);
  expect(trigger.parentElement).toHaveAttribute('open');
  fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(trigger.parentElement).not.toHaveAttribute('open');
  expect(trigger).toHaveFocus();
});

it('opens the clicked member with direct cover controls and no detail reads for loaded rows', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  changeGroup.mockRejectedValueOnce(new Error('cover unavailable'));
  render(
    <QueryClientProvider client={client}>
      <PhotoStackLightbox
        stack={stack}
        initialAssetId="b"
        members={
          new Map([
            ['a', cover],
            ['b', second],
          ])
        }
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('dialog', { name: 'Second' })).toBeVisible();
  // The viewer watches its active asset. An already loaded sibling needs no query.
  expect(
    client.getQueryCache().findAll({ queryKey: ['eagle', 'owner', 'PHOTO', 'stack-asset'] }),
  ).toHaveLength(1);
  const choose = screen.getByRole('button', { name: '设为主图' });
  expect(choose.closest('details')).toBeNull();
  fireEvent.click(choose);
  expect(await screen.findByText('cover unavailable')).toBeVisible();
  expect(choose).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '查看第 1 张照片' }));
  expect(screen.getByRole('button', { name: '当前主图' })).toBeDisabled();
  expect(fetchAsset).not.toHaveBeenCalled();
  expect(changeGroup).toHaveBeenCalledWith('stack', { bestAssetId: 'b' });
});

it('uses only a cached matching frame while opening the group and drops it on member change', async () => {
  const client = new QueryClient();
  const service = getEagleWorkspaceCache(client, 'owner', 'PHOTO').thumbnails;
  const release = vi.fn();
  const acquire = vi
    .spyOn(service, 'acquireCached')
    .mockImplementation((key) =>
      key.startsWith('a:1:') ? { url: 'blob:group-cover', release } : null,
    );
  const load = vi.spyOn(service, 'load');
  const view = render(
    <QueryClientProvider client={client}>
      <PhotoStackLightbox stack={stack} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  expect(view.container.querySelector('img[src="blob:group-cover"]')).toBeInTheDocument();
  expect(acquire).toHaveBeenCalledWith(expect.stringContaining('a:1:'));
  fireEvent.click(screen.getByRole('button', { name: '查看第 2 张照片' }));
  expect(view.container.querySelector('img[src="blob:group-cover"]')).toBeNull();
  await screen.findByRole('dialog', { name: 'Second' });
  expect(release).toHaveBeenCalledOnce();
  expect(load).not.toHaveBeenCalled();
  view.unmount();
  client.clear();
});

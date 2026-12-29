import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { EagleSendAssetsMenuItem } from './EagleSendAssetsMenuItem';
const { enqueue, legacySend } = vi.hoisted(() => ({ enqueue: vi.fn(), legacySend: vi.fn() }));
vi.mock('../../lib/library-workspace', () => ({
  useLibraryWorkspace: () => ({
    ownerId: 'owner',
    libraryMode: 'MATERIAL',
    api: { sendEagleAssets: legacySend },
  }),
}));
vi.mock('../../lib/asset-operations-api', () => ({
  createAssetOperationsApi: () => ({ enqueue }),
}));
const receipt = {
  id: 'operation',
  kind: 'SEND',
  libraryMode: 'MATERIAL',
  total: 2,
  queued: 2,
  running: 0,
  completed: 0,
  failed: 0,
  cancelled: 0,
  state: 'QUEUED',
  errors: [],
};
beforeEach(() => {
  enqueue.mockReset().mockResolvedValue(receipt);
  legacySend.mockReset();
});
function mount() {
  const client = new QueryClient();
  const accepted = vi.fn();
  const view = render(
    <QueryClientProvider client={client}>
      <EagleSendAssetsMenuItem
        assetIds={['one', 'two']}
        label="发送到照片"
        targetMode="PHOTO"
        disabled={false}
        onQueued={accepted}
      />
    </QueryClientProvider>,
  );
  return { ...view, client, accepted };
}
it('releases the menu while the accepted transfer is still running', async () => {
  legacySend.mockImplementation(() => new Promise(() => undefined));
  const { accepted } = mount();
  fireEvent.click(screen.getByRole('menuitem'));
  fireEvent.click(screen.getByRole('button', { name: '确认移动' }));
  await waitFor(() => expect(accepted).toHaveBeenCalledWith(receipt));
  expect(enqueue).toHaveBeenCalledWith({
    assetIds: ['one', 'two'],
    kind: 'SEND',
    targetMode: 'PHOTO',
    operationId: expect.any(String),
  });
  expect(legacySend).not.toHaveBeenCalled();
});
it('reuses the submission identity after an acknowledgement failure without claiming completion', async () => {
  enqueue.mockRejectedValueOnce(new Error('network unavailable'));
  const { accepted } = mount();
  fireEvent.click(screen.getByRole('menuitem'));
  fireEvent.click(screen.getByRole('button', { name: '确认移动' }));
  await screen.findByRole('alert');
  expect(accepted).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认移动' }));
  await waitFor(() => expect(accepted).toHaveBeenCalledOnce());
  expect(enqueue.mock.calls[0][0].operationId).toBe(enqueue.mock.calls[1][0].operationId);
});
it('updates queue status but never invokes an old page callback after navigation', async () => {
  let finish!: (value: unknown) => void;
  enqueue.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = mount();
  const invalidate = vi.spyOn(view.client, 'invalidateQueries');
  fireEvent.click(screen.getByRole('menuitem'));
  fireEvent.click(screen.getByRole('button', { name: '确认移动' }));
  view.unmount();
  finish(receipt);
  await waitFor(() =>
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['eagle', 'owner', 'MATERIAL', 'operations'],
    }),
  );
  expect(view.accepted).not.toHaveBeenCalled();
});

it('describes the move and returns focus without sending when cancelled', () => {
  mount();
  const trigger = screen.getByRole('menuitem');
  trigger.focus();
  fireEvent.click(trigger);
  const decision = screen.getByRole('alertdialog', { name: '发送到照片' });
  expect(decision).toHaveTextContent('将 2 项从「素材」移到「照片」');
  expect(decision).toHaveTextContent('也不会放入回收站');
  const cancel = screen.getByRole('button', { name: '取消' });
  expect(cancel).toHaveFocus();
  fireEvent.click(cancel);
  expect(trigger).toHaveFocus();
  expect(enqueue).not.toHaveBeenCalled();
});

import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AssetOperationSummary } from '@sekereagle/library-core';
import { renderInWorkspace } from '../../test/render-in-workspace';
import { EagleOperationNotices } from './EagleOperationNotices';
import { getEagleWorkspaceCache } from './eagle-workspace-cache';
const mocks = vi.hoisted(() => ({
  enqueue: vi.fn(),
  retry: vi.fn(),
  undo: vi.fn(),
  list: vi.fn(),
  cleanup: vi.fn(),
}));
vi.mock('../../lib/asset-operations-api', () => ({ createAssetOperationsApi: () => mocks }));
vi.mock('../../lib/eagle-duplicates-api', () => ({ createDuplicatesApi: () => mocks }));
const summary = (patch: Partial<AssetOperationSummary> = {}): AssetOperationSummary => ({
  id: 'delete',
  kind: 'TRASH',
  libraryMode: 'MATERIAL',
  total: 2,
  completed: 1,
  failed: 1,
  queued: 0,
  running: 0,
  cancelled: 0,
  state: 'STOPPED',
  errors: [{ code: 'ASSET_CHANGED', count: 1 }],
  ...patch,
});
function fixture() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  const changes = getEagleWorkspaceCache(client, 'owner', 'MATERIAL').operations;
  return {
    client,
    changes,
    show: () =>
      renderInWorkspace(
        <QueryClientProvider client={client}>
          <EagleOperationNotices />
        </QueryClientProvider>,
      ),
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.enqueue.mockImplementation(async (input) =>
    summary({ id: input.operationId, queued: 1, completed: 0, failed: 0, errors: [] }),
  );
});
it('dismissing a notice leaves the pending deletion and hidden card intact', () => {
  const f = fixture();
  f.changes.begin('delete', 'TRASH', ['a']);
  f.show();
  expect(screen.getByText('正在处理 0 / 1 项')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '关闭操作提示' }));
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(f.changes.hasPending()).toBe(true);
  expect(f.changes.visible('a', false)).toBe(false);
  f.client.clear();
});
it('retries only failed request IDs and never the successfully deleted member or projected companion', async () => {
  const f = fixture();
  f.changes.begin('delete', 'TRASH', ['a', 'b']);
  f.changes.expand('delete', ['motion']);
  f.changes.finish(
    'delete',
    'TRASH',
    [
      { assetIds: ['a'], status: 'COMPLETED', errorCode: null },
      { assetIds: ['b', 'motion'], status: 'FAILED', errorCode: 'ASSET_CHANGED' },
    ],
    summary(),
  );
  f.show();
  expect(screen.getByRole('alert')).toHaveTextContent('已完成 1 项，1 项未完成');
  fireEvent.click(screen.getByRole('button', { name: '重试未完成项' }));
  await waitFor(() =>
    expect(mocks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'TRASH', assetIds: ['b'] }),
    ),
  );
  f.client.clear();
});
it('confirms an uncertain cleanup through its original endpoint with the same durable intent', async () => {
  const f = fixture();
  const input = { operationId: 'cleanup', allExact: true, revision: 'revision' };
  f.changes.begin('cleanup', 'DUPLICATE_CLEANUP', []);
  f.changes.setDuplicateInput('cleanup', input);
  f.changes.uncertain('cleanup', '连接中断');
  mocks.cleanup.mockResolvedValue({ operationId: 'cleanup' });
  mocks.list.mockResolvedValue([
    summary({
      id: 'cleanup',
      kind: 'DUPLICATE_CLEANUP',
      queued: 2,
      failed: 0,
      completed: 0,
      errors: [],
    }),
  ]);
  f.show();
  fireEvent.click(screen.getByRole('button', { name: '重试确认' }));
  await waitFor(() => expect(mocks.cleanup).toHaveBeenCalledWith(input));
  expect(mocks.enqueue).not.toHaveBeenCalled();
  await waitFor(() => expect(f.changes.entries[0]?.uncertain).toBe(false));
  f.client.clear();
});
it('persists a successful undo acknowledgment and exposes its restore task', async () => {
  const f = fixture();
  f.changes.begin('delete', 'TRASH', ['a']);
  mocks.undo.mockResolvedValue(
    summary({
      id: 'undo',
      undoOf: 'delete',
      kind: 'RESTORE',
      queued: 1,
      completed: 0,
      failed: 0,
      errors: [],
    }),
  );
  f.show();
  fireEvent.click(screen.getByRole('button', { name: '撤销删除' }));
  await waitFor(() => expect(mocks.undo).toHaveBeenCalledWith('delete', expect.any(String)));
  await waitFor(() =>
    expect(f.changes.entries.find((row) => row.id === 'delete')?.undoId).toBe('undo'),
  );
  expect(f.changes.get('undo')?.pending).toBe(true);
  expect(screen.getByRole('status')).toHaveTextContent('恢复');
  expect(screen.queryByText('移入回收站')).not.toBeInTheDocument();
  act(() => f.changes.finish('delete', 'TRASH', [], summary()));
  expect(screen.getByRole('alert')).toHaveTextContent('1 项未完成');
  expect(screen.getByRole('button', { name: '重试未完成项' })).toBeEnabled();
  f.client.clear();
});
it('auto-dismisses successful completion but retains a definitive error without resource IDs', () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    f.changes.begin('delete', 'TRASH', ['a']);
    f.changes.finish(
      'delete',
      'TRASH',
      [],
      summary({ total: 1, completed: 1, failed: 0, errors: [] }),
    );
    f.changes.begin('rejected', 'DUPLICATE_CLEANUP', []);
    f.changes.reject('rejected', '请重新检查');
    f.show();
    expect(screen.getByText('已完成 1 项')).toBeVisible();
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.queryByText('已完成 1 项')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('请重新检查');
    f.client.clear();
  } finally {
    vi.useRealTimers();
  }
});

it('reports cancelled and skipped work separately from successful deletion', () => {
  const f = fixture();
  f.changes.begin('delete', 'TRASH', ['a', 'b']);
  f.changes.finish(
    'delete',
    'TRASH',
    [],
    summary({ total: 2, completed: 1, skipped: 1, cancelled: 1, failed: 0, errors: [] }),
  );
  f.show();
  expect(screen.getByText('已完成 0 项')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '撤销删除' })).toBeNull();
  expect(screen.getByText('已取消 1 项')).toBeInTheDocument();
  expect(screen.getByText('已跳过 1 项已移除的内容')).toBeInTheDocument();
  expect(f.changes.visible('a', false)).toBe(true);
  f.client.clear();
});

it('uses the chosen destination before acknowledgement and when confirming a lost receipt', async () => {
  const f = fixture();
  f.changes.begin('send', 'SEND', ['a', 'b'], 2, 'WORKS');
  f.changes.uncertain('send', '连接中断');
  f.show();
  expect(screen.getByText('发送到作品')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '重试确认' }));
  await waitFor(() =>
    expect(mocks.enqueue).toHaveBeenCalledWith({
      operationId: 'send',
      kind: 'SEND',
      assetIds: ['a', 'b'],
      targetMode: 'WORKS',
    }),
  );
  f.client.clear();
});

it('retries failed moves in the original library direction', async () => {
  const f = fixture();
  f.changes.begin('send', 'SEND', ['a', 'b'], 2, 'TEMPORARY');
  f.changes.finish(
    'send',
    'SEND',
    [{ assetIds: ['b'], status: 'FAILED', errorCode: 'ASSET_CHANGED' }],
    summary({ kind: 'SEND', targetMode: 'TEMPORARY', id: 'send' }),
  );
  f.show();
  fireEvent.click(screen.getByRole('button', { name: '重试未完成项' }));
  await waitFor(() =>
    expect(mocks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'SEND', assetIds: ['b'], targetMode: 'TEMPORARY' }),
    ),
  );
  f.client.clear();
});

it('keeps an undo visible while hovered or keyboard focused, then resumes its remaining time', () => {
  vi.useFakeTimers();
  const f = fixture();
  try {
    f.changes.begin('delete', 'TRASH', ['a']);
    f.changes.finish(
      'delete',
      'TRASH',
      [],
      summary({ total: 1, completed: 1, failed: 0, errors: [] }),
    );
    f.show();
    const undo = screen.getByRole('button', { name: '撤销删除' });
    act(() => vi.advanceTimersByTime(4200));
    fireEvent.mouseEnter(undo);
    fireEvent.focus(undo);
    fireEvent.mouseLeave(undo);
    act(() => vi.advanceTimersByTime(7000));
    expect(undo).toBeVisible();
    fireEvent.blur(undo);
    act(() => vi.advanceTimersByTime(1700));
    expect(undo).toBeVisible();
    act(() => vi.advanceTimersByTime(101));
    expect(undo).not.toBeInTheDocument();
  } finally {
    f.client.clear();
    vi.useRealTimers();
  }
});
it('does not present an unknown total as zero out of zero', () => {
  const f = fixture();
  f.changes.begin('empty', 'EMPTY_TRASH', []);
  f.show();
  expect(screen.getByRole('status')).toHaveTextContent('正在处理…');
  expect(screen.getByRole('status')).not.toHaveTextContent('0 / 0');
  f.client.clear();
});

it('keeps the initiating favorite action distinct from the underlying manual tag command', () => {
  const f = fixture();
  f.changes.begin('favorite', 'METADATA_COMMAND', []);
  f.changes.observe(
    summary({
      id: 'favorite',
      kind: 'METADATA_COMMAND',
      commandType: 'ASSET_TAGS',
      state: 'QUEUED',
      queued: 1,
      completed: 0,
      failed: 0,
      errors: [],
    }),
  );
  f.changes.describe('favorite', 'unfavorite');
  f.show();
  expect(screen.getByRole('status')).toHaveTextContent('取消收藏');
  expect(screen.getByRole('status')).not.toHaveTextContent('人工标签');
  f.client.clear();
});

it('fades long-running progress without cancelling the task or hiding a later failure', () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    f.changes.begin('tag', 'METADATA_COMMAND', ['a']);
    f.show();
    act(() => vi.advanceTimersByTime(3500));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(f.changes.hasPending()).toBe(true);
    act(() => f.changes.reject('tag', '无法保存标签'));
    expect(screen.getByRole('alert')).toHaveTextContent('无法保存标签');
    f.client.clear();
  } finally {
    vi.useRealTimers();
  }
});

it('clears ordinary successes promptly without losing the undo window for deletes', () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    for (const kind of ['METADATA_COMMAND', 'TRASH'] as const) {
      f.changes.begin(kind, kind, ['a']);
      f.changes.finish(kind, kind, [], summary({ id: kind, kind, failed: 0, errors: [] }));
    }
    f.show();
    expect(screen.getAllByRole('status')).toHaveLength(2);
    act(() => vi.advanceTimersByTime(2500));
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('button', { name: '撤销删除' })).toBeVisible();
    f.client.clear();
  } finally {
    vi.useRealTimers();
  }
});

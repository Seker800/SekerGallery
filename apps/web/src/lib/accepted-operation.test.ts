import { expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { isAcceptedOperation, observeAcceptedOperation } from './accepted-operation';
import { getEagleWorkspaceCache } from '../components/eagle/eagle-workspace-cache';
import type { AssetOperationSummary } from '@sekereagle/library-core';
const summary: AssetOperationSummary = {
  id: 'queued-command',
  kind: 'METADATA_COMMAND',
  libraryMode: 'PHOTO',
  total: 2,
  completed: 0,
  running: 0,
  queued: 2,
  failed: 0,
  cancelled: 0,
  state: 'QUEUED',
  errors: [],
};
it('registers the durable receipt in the matching owner and mode without waiting for reads', () => {
  const client = new QueryClient();
  const invalidate = vi
    .spyOn(client, 'invalidateQueries')
    .mockReturnValue(new Promise(() => undefined));
  expect(observeAcceptedOperation(client, 'owner-a', 'PHOTO', summary)).toBe(true);
  expect(getEagleWorkspaceCache(client, 'owner-a', 'PHOTO').operations.hasPending()).toBe(true);
  expect(getEagleWorkspaceCache(client, 'owner-b', 'PHOTO').operations.hasPending()).toBe(false);
  expect(getEagleWorkspaceCache(client, 'owner-a', 'MATERIAL').operations.hasPending()).toBe(false);
  expect(invalidate).toHaveBeenCalledOnce();
});
it('does not confuse counts or completed data with an accepted operation or cross modes', () => {
  const client = new QueryClient();
  expect(isAcceptedOperation({ queued: 2 })).toBe(false);
  expect(isAcceptedOperation(undefined)).toBe(false);
  expect(observeAcceptedOperation(client, 'owner', 'MATERIAL', summary)).toBe(false);
  expect(getEagleWorkspaceCache(client, 'owner', 'MATERIAL').operations.hasPending()).toBe(false);
});

it('coalesces the first status check for rapid asset commands per workspace and cancels on privacy reset', () => {
  vi.useFakeTimers();
  try {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const first = { ...summary, commandType: 'ASSET_TAGS' };
    observeAcceptedOperation(client, 'owner', 'PHOTO', first);
    observeAcceptedOperation(client, 'owner', 'PHOTO', {
      ...first,
      id: 'second',
      commandType: 'ASSET_UPDATE',
    });
    observeAcceptedOperation(client, 'other', 'PHOTO', { ...first, id: 'other' });
    expect(invalidate).not.toHaveBeenCalled();
    getEagleWorkspaceCache(client, 'other', 'PHOTO').clearNavigation();
    vi.advanceTimersByTime(500);
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({
      queryKey: ['eagle', 'owner', 'PHOTO', 'operations'],
    });
    client.clear();
  } finally {
    vi.useRealTimers();
  }
});

it('shares a bounded early status read across deletion, late undo and send, and checks terminal responses immediately', () => {
  vi.useFakeTimers();
  try {
    const client = new QueryClient();
    const cache = getEagleWorkspaceCache(client, 'owner', 'PHOTO');
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    for (const kind of ['TRASH', 'RESTORE', 'SEND'] as const) {
      cache.beginOperation(kind, kind, ['a']);
      cache.observeAccepted({ ...summary, id: kind, kind });
      expect(invalidate).not.toHaveBeenCalled();
      vi.advanceTimersByTime(300);
    }
    expect(invalidate).toHaveBeenCalledTimes(1);
    cache.observeAccepted({
      ...summary,
      id: 'SEND',
      kind: 'SEND',
      queued: 0,
      completed: 2,
      state: 'COMPLETED',
    });
    expect(invalidate).toHaveBeenCalledTimes(2);
    client.clear();
  } finally {
    vi.useRealTimers();
  }
});

it.each(['PHOTO_GROUP_UPDATE', 'ASSET_TAGS', 'ASSET_TAGS_REPLACE'])(
  'checks a single %s early but preserves the shared debounce for a burst',
  (commandType) => {
    vi.useFakeTimers();
    const client = new QueryClient();
    try {
      const invalidate = vi.spyOn(client, 'invalidateQueries');
      const single = { ...summary, total: 1, queued: 1, commandType };
      observeAcceptedOperation(client, 'owner', 'PHOTO', single, ['a']);
      vi.advanceTimersByTime(149);
      expect(invalidate).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(invalidate).toHaveBeenCalledTimes(1);
      observeAcceptedOperation(client, 'owner', 'PHOTO', { ...single, id: 'next' });
      vi.advanceTimersByTime(100);
      observeAcceptedOperation(client, 'owner', 'PHOTO', { ...single, id: 'third' });
      vi.advanceTimersByTime(399);
      expect(invalidate).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(invalidate).toHaveBeenCalledTimes(2);
    } finally {
      client.clear();
      vi.useRealTimers();
    }
  },
);

it('keeps the standard settling time for multi-item manual tag changes', () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  try {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    observeAcceptedOperation(client, 'owner', 'PHOTO', { ...summary, commandType: 'ASSET_TAGS' }, [
      'a',
      'b',
    ]);
    vi.advanceTimersByTime(399);
    expect(invalidate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(invalidate).toHaveBeenCalledOnce();
  } finally {
    client.clear();
    vi.useRealTimers();
  }
});

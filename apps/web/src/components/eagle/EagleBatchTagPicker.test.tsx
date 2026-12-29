import userEvent from '@testing-library/user-event';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EagleManualTag } from '../../lib/eagle-api';
import { EagleBatchTagPicker } from './EagleBatchTagPicker';

function tag(
  id: string,
  name: string,
  pinyin = name,
  pinyinInitials = name,
  lastUsedAt: string | null = null,
): EagleManualTag {
  return {
    id,
    name,
    color: null,
    groupId: null,
    groupIds: [],
    isStarred: false,
    rowVersion: 1,
    assetCount: 0,
    lastUsedAt,
    pinyin,
    pinyinInitials,
  };
}

describe('EagleBatchTagPicker', () => {
  it('keeps all tags in the existing list and adds a recent-use column ordered by recency', () => {
    render(
      <EagleBatchTagPicker
        assetCount={1}
        tags={[
          { ...tag('popular', '高频标签'), assetCount: 100 },
          {
            ...tag('older', '较早使用', 'jiao zao shi yong', 'jzsy', '2026-08-20T10:00:00Z'),
            assetCount: 5,
          },
          {
            ...tag('newer', '最近使用', 'zui jin shi yong', 'zjsy', '2026-08-28T10:00:00Z'),
            assetCount: 10,
          },
        ]}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const allTags = screen.getByRole('region', { name: '所有标签' });
    const recentTags = screen.getByRole('region', { name: '最近使用' });
    expect(
      within(allTags)
        .getAllByRole('checkbox')
        .map((checkbox) => checkbox.ariaLabel),
    ).toEqual(['高频标签', '最近使用', '较早使用']);
    expect(
      within(recentTags)
        .getAllByRole('checkbox')
        .map((checkbox) => checkbox.ariaLabel),
    ).toEqual(['最近使用（最近使用）', '较早使用（最近使用）']);

    fireEvent.click(within(recentTags).getByRole('checkbox', { name: '最近使用（最近使用）' }));
    expect(within(allTags).getByRole('checkbox', { name: '最近使用' })).toBeChecked();
  });

  it('searches a large tag collection by pinyin initials and applies multiple tags once', () => {
    const onApply = vi.fn();
    const tags = [
      tag('inspiration', '灵感', 'ling gan', 'lg'),
      tag('night', '夜间氛围', 'ye jian fen wei', 'yjfw'),
      ...Array.from({ length: 98 }, (_, index) => tag(`tag-${index}`, `标签 ${index}`)),
    ];

    render(<EagleBatchTagPicker assetCount={3} tags={tags} onApply={onApply} onClose={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: '添加标签' });
    expect(within(dialog).getAllByRole('checkbox').length).toBeLessThan(30);
    fireEvent.change(within(dialog).getByRole('searchbox', { name: '搜索可添加标签' }), {
      target: { value: 'yjfw' },
    });
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '夜间氛围' }));

    fireEvent.change(within(dialog).getByRole('searchbox', { name: '搜索可添加标签' }), {
      target: { value: 'lg' },
    });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '灵感' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '添加 2 个标签到 3 项素材' }));

    expect(onApply).toHaveBeenCalledWith(['night', 'inspiration']);
  });

  it('creates a missing tag, selects it and includes it in the batch apply', async () => {
    const onApply = vi.fn();
    const onCreate = vi.fn().mockResolvedValue(tag('new-tag', '新标签', 'xin biaoqian', 'xbq'));

    render(
      <EagleBatchTagPicker
        assetCount={2}
        tags={[tag('inspiration', '灵感', 'ling gan', 'lg')]}
        onApply={onApply}
        onCreate={onCreate}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: '添加标签' });
    fireEvent.change(within(dialog).getByRole('searchbox', { name: '搜索可添加标签' }), {
      target: { value: '新标签' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '创建标签 新标签' }));

    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('新标签'));
    expect(within(dialog).getByRole('checkbox', { name: '新标签' })).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: '添加 1 个标签到 2 项素材' }));
    expect(onApply).toHaveBeenCalledWith(['new-tag']);
  });

  it('does not offer to recreate an existing tag with the same normalized name', () => {
    render(
      <EagleBatchTagPicker
        assetCount={1}
        tags={[tag('inspiration', '灵感', 'ling gan', 'lg')]}
        onApply={vi.fn()}
        onCreate={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: '添加标签' });
    fireEvent.change(within(dialog).getByRole('searchbox', { name: '搜索可添加标签' }), {
      target: { value: '  灵感  ' },
    });
    expect(within(dialog).queryByRole('button', { name: '创建标签 灵感' })).not.toBeInTheDocument();
  });

  it('does not offer to create a pinyin query when it already matches a tag', () => {
    render(
      <EagleBatchTagPicker
        assetCount={1}
        tags={[tag('night', '夜间氛围', 'ye jian fen wei', 'yjfw')]}
        onApply={vi.fn()}
        onCreate={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: '添加标签' });
    fireEvent.change(within(dialog).getByRole('searchbox', { name: '搜索可添加标签' }), {
      target: { value: 'yjfw' },
    });
    expect(within(dialog).getByRole('checkbox', { name: '夜间氛围' })).toBeVisible();
    expect(within(dialog).queryByRole('button', { name: '创建标签 yjfw' })).not.toBeInTheDocument();
  });

  it('removes selected manual tags and shows their coverage in the current asset selection', () => {
    const onApply = vi.fn();

    render(
      <EagleBatchTagPicker
        mode="remove"
        assetCount={2}
        tags={[
          tag('inspiration', '灵感', 'ling gan', 'lg'),
          tag('night', '夜间氛围', 'ye jian fen wei', 'yjfw'),
        ]}
        selectedAssetCountByTagId={{ inspiration: 2, night: 1 }}
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: '移除人工标签' });
    expect(within(dialog).getByText('灵感 · 2/2')).toBeInTheDocument();
    expect(within(dialog).getByText('夜间氛围 · 1/2')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /创建标签/ })).not.toBeInTheDocument();

    fireEvent.change(within(dialog).getByRole('searchbox', { name: '搜索可移除标签' }), {
      target: { value: 'lg' },
    });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '灵感' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '从 2 项素材移除 1 个标签' }));

    expect(onApply).toHaveBeenCalledWith(['inspiration']);
  });

  it('creates a differently named tag even when a similar tag matches', () => {
    render(
      <EagleBatchTagPicker
        assetCount={2}
        tags={[tag('travel-2025', '旅行 2025')]}
        onApply={vi.fn()}
        onCreate={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: '添加标签' });
    const search = within(dialog).getByRole('searchbox', { name: '搜索可添加标签' });

    fireEvent.change(search, { target: { value: '旅行' } });
    expect(within(dialog).getByRole('button', { name: '创建标签 旅行' })).toBeVisible();

    fireEvent.change(search, { target: { value: '旅行 2025' } });
    expect(within(dialog).queryByRole('button', { name: /创建标签/ })).not.toBeInTheDocument();
  });

  it('shows a new-tag row before typing and focuses the search box', () => {
    render(
      <EagleBatchTagPicker
        assetCount={1}
        tags={[]}
        onApply={vi.fn()}
        onCreate={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: '添加标签' });
    const create = within(dialog).getByRole('button', { name: '新建标签' });
    expect(create).toHaveTextContent('输入名称后创建');
    fireEvent.click(create);
    expect(within(dialog).getByRole('searchbox', { name: '搜索可添加标签' })).toHaveFocus();
  });

  it('creates on Enter instead of applying when a new name is pending', async () => {
    const onCreate = vi.fn().mockResolvedValue(tag('new-tag', '新标签'));
    const onApply = vi.fn();
    render(
      <EagleBatchTagPicker
        assetCount={2}
        tags={[tag('inspiration', '灵感', 'ling gan', 'lg')]}
        onApply={onApply}
        onCreate={onCreate}
        onClose={vi.fn()}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: '添加标签' });
    fireEvent.change(within(dialog).getByRole('searchbox', { name: '搜索可添加标签' }), {
      target: { value: '新标签' },
    });
    expect(within(dialog).getByRole('searchbox')).toHaveFocus();
    await userEvent.keyboard('{Enter}');

    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('新标签'));
    expect(onApply).not.toHaveBeenCalled();
  });

  it('filters tags by group and shows how many selected assets already have a tag', () => {
    render(
      <EagleBatchTagPicker
        assetCount={3}
        tags={[{ ...tag('travel', '旅行'), groupId: 'group-travel' }, tag('night', '夜景')]}
        manualTagGroups={[
          {
            id: 'group-travel',
            name: '旅行',
            color: null,
            description: null,
            rowVersion: 1,
            tagCount: 1,
          },
        ]}
        selectedAssetCountByTagId={{ travel: 2 }}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: '添加标签' });
    expect(within(dialog).getByText('已应用 2/3')).toBeVisible();
    expect(within(dialog).getByText('已应用 0/3')).toBeVisible();

    fireEvent.change(within(dialog).getByRole('combobox', { name: '按标签组筛选' }), {
      target: { value: 'GROUP:group-travel' },
    });
    expect(within(dialog).getByRole('checkbox', { name: '旅行' })).toBeVisible();
    expect(within(dialog).queryByRole('checkbox', { name: '夜景' })).not.toBeInTheDocument();
  });

  it('applies the current selection with the modifier shortcut', () => {
    const onApply = vi.fn();
    render(
      <EagleBatchTagPicker
        assetCount={2}
        tags={[tag('inspiration', '灵感', 'ling gan', 'lg')]}
        onApply={onApply}
        onCreate={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: '添加标签' });
    const search = within(dialog).getByRole('searchbox', { name: '搜索可添加标签' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '灵感' }));
    fireEvent.keyDown(search, { key: 'Enter', metaKey: true });
    expect(onApply).toHaveBeenCalledWith(['inspiration']);
  });
});

it('keeps options in place when checking one and accepts an exact search on Enter', async () => {
  const apply = vi.fn();
  render(
    <EagleBatchTagPicker
      assetCount={2}
      tags={[tag('a', 'A'), tag('b', 'B')]}
      onApply={apply}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'B' }));
  expect(screen.getAllByRole('checkbox')[0]).toHaveAccessibleName('A');
  const input = screen.getByRole('searchbox');
  input.focus();
  await userEvent.type(input, 'A{Enter}');
  expect(apply).not.toHaveBeenCalled();
  expect(screen.getByRole('checkbox', { name: 'A' })).toBeChecked();
  expect(input).toHaveValue('');
  await userEvent.keyboard('{Enter}');
  expect(apply).toHaveBeenCalledWith(['b', 'a']);
});

it('creates and attaches one missing tag directly without duplicate writes or an implicit retry', async () => {
  let resolve!: (value: EagleManualTag) => void;
  const create = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(
      () =>
        new Promise<EagleManualTag>((done) => {
          resolve = done;
        }),
    );
  const apply = vi.fn();
  render(
    <EagleBatchTagPicker
      assetCount={128}
      countedAssetCount={40}
      tags={[]}
      onCreate={create}
      onApply={apply}
      onClose={vi.fn()}
    />,
  );
  const input = screen.getByRole('searchbox');
  fireEvent.change(input, { target: { value: '山谷' } });
  expect(screen.getByText(/只统计已加载的 40 项/)).toHaveTextContent('全部 128 项');
  fireEvent.click(screen.getByRole('button', { name: '创建并添加' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '创建并添加' })).toBeEnabled());
  expect(apply).not.toHaveBeenCalled();
  expect(input).toHaveValue('山谷');
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
  resolve(tag('new', '山谷'));
  await waitFor(() => expect(apply).toHaveBeenCalledExactlyOnceWith(['new']));
  expect(create).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('checkbox', { name: '山谷' })).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: '添加 1 个标签到 128 项素材' }));
  expect(apply).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledTimes(2);
});

it('never starts assignment after closing a dialog during creation', async () => {
  let resolve!: (value: EagleManualTag) => void;
  const request = new Promise<EagleManualTag>((done) => {
    resolve = done;
  });
  const apply = vi.fn();
  const picker = render(
    <EagleBatchTagPicker
      assetCount={2}
      tags={[]}
      onCreate={() => request}
      onApply={apply}
      onClose={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '山谷' } });
  fireEvent.click(screen.getByRole('button', { name: '创建并添加' }));
  picker.unmount();
  resolve(tag('new', '山谷'));
  await request;
  expect(apply).not.toHaveBeenCalled();
});

it('keeps the latest Enter choice in view after clearing a search in a large library', async () => {
  const tags = Array.from({ length: 250 }, (_, i) => tag(String(i), 'A' + i));
  const create = vi.fn().mockResolvedValue(tag('new', 'Zebra'));
  render(
    <EagleBatchTagPicker
      assetCount={1}
      tags={tags}
      onApply={vi.fn()}
      onCreate={create}
      onClose={vi.fn()}
    />,
  );
  const input = screen.getByRole('searchbox');
  await userEvent.type(input, 'Zebra{Enter}');
  expect(await screen.findByRole('checkbox', { name: 'Zebra' })).toBeChecked();
  await userEvent.type(input, 'A249{Enter}');
  expect(screen.getByRole('checkbox', { name: 'A249' })).toBeChecked();
  const first = screen.getAllByRole('checkbox')[0];
  expect(first).toHaveAccessibleName('A249');
  fireEvent.click(first);
  expect(screen.getAllByRole('checkbox')[0]).toBe(first);
  expect(create).toHaveBeenCalledTimes(1);
});

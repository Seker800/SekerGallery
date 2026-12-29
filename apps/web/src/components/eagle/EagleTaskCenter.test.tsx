import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LibraryWorkspaceProvider } from '../../lib/library-workspace';
import * as api from '../../lib/eagle-task-center-api';
import { EagleTaskCenter } from './EagleTaskCenter';

const operationList = vi.hoisted(() => vi.fn(async () => []));
vi.mock('../../lib/asset-operations-api', () => ({
  createAssetOperationsApi: () => ({ list: operationList }),
}));
vi.mock('../../lib/eagle-task-center-api', () => ({
  fetchEagleTaskCenter: vi.fn(),
  fetchEagleTaskHistory: vi.fn(),
  fetchEagleTaskEvents: vi.fn(),
  updateEagleTaskSchedule: vi.fn(),
  retryEagleTaskFamily: vi.fn(),
  startEagleTaskFamily: vi.fn(),
  updateEagleTaskPolicy: vi.fn(),
  createEagleTaskCenterApi: vi.fn(),
}));
vi.mock('./EagleProcessingPage', () => ({ EagleProcessingPage: () => <div>处理记录详情</div> }));
const summary = {
  worker: 'ONLINE' as const,
  settings: {
    mode: 'NIGHT',
    nightStart: '23:00',
    nightEnd: '06:00',
    timeZone: 'Asia/Shanghai' as const,
  },
  refreshedAt: '2026-10-24T04:00:00Z',
  groups: [
    {
      id: 'EMBEDDING' as const,
      background: true,
      queued: 12,
      running: 0,
      failed: 0,
      completed: 8,
      approval: 0,
      waiting: [{ reason: 'SCHEDULE' as const, count: 12, nextAt: '2026-10-24T15:00:00Z' }],
      steps: [
        { id: 'GENERATE_EMBEDDING', queued: 12, running: 0, failed: 0, completed: 8, approval: 0 },
      ],
    },
  ],
};
function mount(props = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <LibraryWorkspaceProvider ownerId="owner" libraryMode="MATERIAL">
        <EagleTaskCenter {...props} />
      </LibraryWorkspaceProvider>
    </QueryClientProvider>,
  );
}
function navigate(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}
function mountBackground(props = {}) {
  mount(props);
  navigate('后台处理');
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue(summary);
  vi.mocked(api.fetchEagleTaskHistory).mockResolvedValue({ ...summary, groups: [] });
  vi.mocked(api.updateEagleTaskSchedule).mockResolvedValue(summary.settings);
  const emptyApi = () => ({
    fetchEagleTaskCenter: vi.fn().mockResolvedValue({ ...summary, groups: [] }),
    fetchEagleTaskHistory: vi.fn().mockResolvedValue({ ...summary, groups: [] }),
    fetchEagleTaskEvents: vi.fn().mockResolvedValue([]),
    updateEagleTaskSchedule: vi.fn().mockResolvedValue(summary.settings),
    updateEagleTaskPolicy: vi.fn(),
    retryEagleTaskFamily: vi.fn(),
    startEagleTaskFamily: vi.fn(),
  });
  const additional = { PHOTO: emptyApi(), WORKS: emptyApi(), TEMPORARY: emptyApi() };
  vi.mocked(api.createEagleTaskCenterApi).mockImplementation((mode = 'MATERIAL') =>
    mode !== 'MATERIAL'
      ? additional[mode]
      : {
          fetchEagleTaskCenter: api.fetchEagleTaskCenter,
          fetchEagleTaskHistory: api.fetchEagleTaskHistory,
          fetchEagleTaskEvents: api.fetchEagleTaskEvents,
          updateEagleTaskSchedule: api.updateEagleTaskSchedule,
          updateEagleTaskPolicy: api.updateEagleTaskPolicy,
          retryEagleTaskFamily: api.retryEagleTaskFamily,
          startEagleTaskFamily: api.startEagleTaskFamily,
        },
  );
});
describe('unified task center', () => {
  it('keeps one status and remaining count visible while technical facts stay collapsed', async () => {
    mountBackground();
    await screen.findByRole('heading', { name: '智能搜索' });
    const card = within(screen.getByRole('article'));
    expect(card.getByText('预览图 + 2B 模型')).not.toBeVisible();
    expect(card.getByText('计算节点 · 较重')).not.toBeVisible();
    expect(card.getByText('等待运行时段')).toBeVisible();
    expect(card.getByText('剩余 12 项')).toBeVisible();
    expect(card.queryByText('计算图片向量，用于文字和相似图搜索。')).not.toBeInTheDocument();
    fireEvent.click(card.getByText('查看处理步骤'));
    expect(card.getByText('预览图 + 2B 模型')).toBeVisible();
    expect(screen.queryByText('按后台安排执行')).not.toBeInTheDocument();
    expect(screen.queryByText('自动维护')).not.toBeInTheDocument();
  });
  it('shows a family pause instead of the global processing window', async () => {
    vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
      ...summary,
      groups: [{ ...summary.groups[0]!, policy: { paused: true, priority: 0 } }],
    });
    mountBackground();
    await screen.findByRole('heading', { name: '智能搜索' });
    expect(within(screen.getByRole('article')).getByText('已暂停')).toBeVisible();
  });
  it.each([
    ['ALWAYS', '随时'],
    ['MANUAL', '已暂停'],
  ])('shows the saved %s schedule without inventing a time window', async (mode, label) => {
    vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
      ...summary,
      settings: { ...summary.settings, mode },
    });
    mountBackground();
    await screen.findByRole('heading', { name: '智能搜索' });
    const card = within(screen.getByRole('article'));
    if (mode === 'ALWAYS') fireEvent.click(card.getByText('查看处理步骤'));
    expect(card.getByText(label)).toBeVisible();
  });
  it('explains location-triggered updates even while scheduled analysis is paused', async () => {
    vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
      ...summary,
      settings: { ...summary.settings, mode: 'MANUAL' },
      groups: [{ ...summary.groups[0]!, id: 'PHOTO_MAP', background: false }],
    });
    mountBackground();
    await screen.findByRole('heading', { name: '照片位置索引' });
    const card = within(screen.getByRole('article'));
    fireEvent.click(card.getByText('查看处理步骤'));
    expect(card.getByText('位置变化后分批更新')).toBeVisible();
  });
  it('separates remaining work from failures and keeps completed counts in details', async () => {
    vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
      ...summary,
      groups: [{ ...summary.groups[0]!, running: 1, failed: 2 }],
    });
    mountBackground();
    await screen.findByRole('heading', { name: '智能搜索' });
    const card = within(screen.getByRole('article'));
    expect(card.getByText('剩余 13 项')).toBeVisible();
    expect(card.getByText('失败 2')).toBeVisible();
    expect(card.queryByText('已完成 8')).not.toBeInTheDocument();
  });
  it('shows completion once without a second ready label', async () => {
    vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
      ...summary,
      groups: [{ ...summary.groups[0]!, queued: 0, waiting: [] }],
    });
    mountBackground();
    await screen.findByRole('heading', { name: '智能搜索' });
    expect(within(screen.getByRole('article')).getByText('已完成')).toBeVisible();
    expect(within(screen.getByRole('article')).queryByText('已就绪')).not.toBeInTheDocument();
  });
  it('groups work by purpose and explains waits before exposing technical steps', async () => {
    mountBackground();
    expect(await screen.findByRole('heading', { name: '任务中心' })).toBeVisible();
    expect(await screen.findByRole('heading', { name: '智能搜索' })).toBeVisible();
    expect(screen.getByText(/等待运行时段/, { selector: 'strong' })).toBeVisible();
    expect(screen.getByText('生成图片向量')).not.toBeVisible();
    fireEvent.click(screen.getByText('查看处理步骤'));
    expect(screen.getByText('生成图片向量')).toBeVisible();
    navigate('设备与诊断');
    fireEvent.click(screen.getByText('其他设备与维护'));
    expect(screen.getByText(/独立封面维护/)).toBeVisible();
  });
  it('lets an ordinary owner pause background work while explaining essential work continues', async () => {
    mountBackground();
    await screen.findByRole('heading', { name: '智能搜索' });
    navigate('运行设置');
    fireEvent.change(screen.getByRole('combobox', { name: '全部图库的后台运行方式' }), {
      target: { value: 'MANUAL' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存安排' }));
    await waitFor(() =>
      expect(api.updateEagleTaskSchedule).toHaveBeenCalledWith({
        mode: 'MANUAL',
        nightStart: '23:00',
        nightEnd: '06:00',
      }),
    );
    expect(screen.getByText(/基础浏览、地图索引和必要清理继续运行/)).toBeVisible();
  });
  it('retains unsaved schedule edits when live status refreshes and offers retry after an error', async () => {
    vi.mocked(api.fetchEagleTaskCenter).mockRejectedValueOnce(new Error('读取失败'));
    mountBackground();
    expect(await screen.findByRole('alert')).toHaveTextContent('读取失败');
    fireEvent.click(screen.getByRole('button', { name: '重试加载' }));
    await screen.findByRole('heading', { name: '智能搜索' });
    navigate('运行设置');
    fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '22:00' } });
    const previousOperationReads = operationList.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    await waitFor(() => expect(api.fetchEagleTaskCenter).toHaveBeenCalledTimes(3));
    await waitFor(() =>
      expect(operationList.mock.calls.length).toBeGreaterThan(previousOperationReads),
    );
    expect(screen.getByLabelText('开始时间')).toHaveValue('22:00');
  });
  it('shows the pending pause action until the server confirms it', async () => {
    vi.mocked(api.updateEagleTaskPolicy).mockImplementation(() => new Promise(() => undefined));
    mountBackground();
    await screen.findByRole('heading', { name: '智能搜索' });
    fireEvent.click(screen.getByRole('button', { name: '暂停这项工作' }));
    expect(await screen.findByRole('button', { name: '正在暂停…' })).toBeDisabled();
  });
  it('pauses one category without exposing or sending a manual priority', async () => {
    mountBackground();
    await screen.findByRole('heading', { name: '智能搜索' });
    fireEvent.click(screen.getByRole('button', { name: '暂停这项工作' }));
    await waitFor(() =>
      expect(api.updateEagleTaskPolicy).toHaveBeenCalledWith({ family: 'EMBEDDING', paused: true }),
    );
    expect(screen.queryByLabelText('处理顺序')).not.toBeInTheDocument();
    expect(api.updateEagleTaskSchedule).not.toHaveBeenCalled();
  });
  it('routes approvals to human review and keeps detailed controls in the same center', async () => {
    const onReview = vi.fn();
    vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
      ...summary,
      groups: [{ ...summary.groups[0]!, id: 'APPROVALS', background: false, approval: 1 }],
    });
    mountBackground({ onReview, canManageProcessing: true });
    fireEvent.click(await screen.findByRole('button', { name: '去审批' }));
    expect(onReview).toHaveBeenCalledOnce();
    navigate('设备与诊断');
    fireEvent.click(screen.getByRole('button', { name: '查看详细处理记录' }));
    expect(screen.getByText('处理记录详情')).toBeVisible();
  });
  it('retries a failed category and offers resume without confusing it with the global schedule', async () => {
    vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
      ...summary,
      worker: 'OFFLINE',
      groups: [
        { ...summary.groups[0]!, failed: 2, running: 1, policy: { paused: true, priority: 1 } },
      ],
    });
    vi.mocked(api.retryEagleTaskFamily).mockResolvedValue({ retried: 2 });
    mountBackground();
    fireEvent.click(await screen.findByRole('button', { name: '重试失败任务' }));
    await waitFor(() => expect(api.retryEagleTaskFamily).toHaveBeenCalledWith('EMBEDDING'));
    await screen.findByText('失败任务已重新排队');
    fireEvent.click(screen.getByRole('button', { name: '继续这项工作' }));
    await waitFor(() =>
      expect(api.updateEagleTaskPolicy).toHaveBeenCalledWith({
        family: 'EMBEDDING',
        paused: false,
      }),
    );
    expect(screen.getByText('处理服务离线')).toBeVisible();
  });
  it('shows an empty library without inventing active tasks, and exposes save failures', async () => {
    vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({ ...summary, groups: [] });
    vi.mocked(api.updateEagleTaskSchedule).mockRejectedValueOnce(new Error('保存失败'));
    mountBackground();
    await screen.findByText('暂时没有后台工作。新任务会自动出现在这里。');
    navigate('运行设置');
    fireEvent.change(screen.getByLabelText('结束时间'), { target: { value: '07:00' } });
    fireEvent.click(screen.getByRole('button', { name: '保存安排' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('部分安排未保存');
  });
});

describe('execution sections', () => {
  it('shows three ordered sections, keeps disabled failures paused, and removes manual priority', async () => {
    vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
      ...summary,
      groups: [
        summary.groups[0]!,
        { ...summary.groups[0]!, id: 'BROWSE', background: false },
        {
          ...summary.groups[0]!,
          id: 'COLOR',
          queued: 0,
          failed: 6,
          availability: 'DISABLED',
          waiting: [],
        },
      ],
    });
    mountBackground();
    const table = await screen.findByRole('table', { name: '后台工作' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(4);
    expect(rows[1]).toHaveTextContent('缩略图与预览');
    expect(rows[2]).toHaveTextContent('代表色提取');
    expect(rows[3]).toHaveTextContent('智能搜索');
    fireEvent.click(within(table).getByRole('button', { name: /代表色提取/ }));
    const details = within(screen.getByRole('article'));
    expect(details.getByText('服务器未启用')).toBeVisible();
    expect(details.queryByRole('button', { name: '继续这项工作' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('处理顺序')).not.toBeInTheDocument();
  });
});

describe('cross-library task visibility and controls', () => {
  it('defaults to all libraries and routes a filtered action to its own library', async () => {
    const other = api.createEagleTaskCenterApi('PHOTO');
    vi.mocked(other.fetchEagleTaskCenter).mockResolvedValue({
      ...summary,
      groups: [{ ...summary.groups[0]!, id: 'COLOR', queued: 7, waiting: [] }],
    });
    mountBackground();
    await screen.findByRole('heading', { name: '代表色提取' });
    expect(screen.getByText('剩余 7 项')).toBeVisible();
    expect(screen.getByRole('table')).toHaveTextContent('智能搜索');
    expect(screen.getByRole('option', { name: '作品' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '临时' })).toBeInTheDocument();
    expect(within(screen.getAllByRole('article')[0]!).getByText('照片')).toBeVisible();
    fireEvent.change(screen.getByLabelText('查看范围'), { target: { value: 'PHOTO' } });
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: '智能搜索' })).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: '暂停这项工作' }));
    await waitFor(() =>
      expect(other.updateEagleTaskPolicy).toHaveBeenCalledWith({ family: 'COLOR', paused: true }),
    );
    expect(api.updateEagleTaskPolicy).not.toHaveBeenCalled();
  });

  it('saves a shared window to all libraries and reports partial failures without claiming success', async () => {
    const other = api.createEagleTaskCenterApi('PHOTO');
    vi.mocked(other.updateEagleTaskSchedule).mockRejectedValue(new Error('Unavailable'));
    mountBackground();
    await screen.findByRole('heading', { name: '智能搜索' });
    navigate('运行设置');
    fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '02:00' } });
    fireEvent.click(screen.getByRole('button', { name: '保存安排' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('部分安排未保存');
    expect(api.updateEagleTaskSchedule).toHaveBeenCalledWith({
      mode: 'NIGHT',
      nightStart: '02:00',
      nightEnd: '06:00',
    });
    expect(other.updateEagleTaskSchedule).toHaveBeenCalledWith({
      mode: 'NIGHT',
      nightStart: '02:00',
      nightEnd: '06:00',
    });
    expect(screen.queryByText('后台安排已保存')).not.toBeInTheDocument();
  });

  it('labels partial totals when one library cannot be loaded instead of silently losing its tasks', async () => {
    const other = api.createEagleTaskCenterApi('PHOTO');
    vi.mocked(other.fetchEagleTaskCenter).mockRejectedValue(new Error('Photo library unavailable'));
    mountBackground();
    expect(await screen.findByRole('alert')).toHaveTextContent('Photo library unavailable');
    expect(screen.getByText('部分图库读取失败，当前合计仅包含已加载的图库。')).toBeVisible();
    expect(screen.getAllByText('剩余 12 项')[0]).toBeVisible();
  });
});

it('shows the active step for a category with several processing stages', async () => {
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
    ...summary,
    groups: [
      {
        ...summary.groups[0],
        id: 'BROWSE',
        background: false,
        running: 1,
        steps: [
          { ...summary.groups[0].steps[0], id: 'GENERATE_PREVIEW', running: 1 },
          { ...summary.groups[0].steps[0], id: 'PROBE_MEDIA', running: 0 },
        ],
      },
    ],
  });
  mountBackground();
  const card = (await screen.findByRole('heading', { name: '缩略图与预览', level: 3 })).closest(
    'article',
  )!;
  expect(within(card).getByText('处理中')).toBeInTheDocument();
  expect(within(card).getByLabelText('当前执行步骤')).toHaveTextContent('生成预览图');
});

it('explains that external batch import records are not live worker activity', async () => {
  mount();
  navigate('设备与诊断');
  expect(
    await screen.findByText(
      'Eagle 批量导入由导入端管理，尚未接入实时状态；历史记录不计入这里的运行任务。',
    ),
  ).toBeInTheDocument();
});

it('does not repeat a single-stage task name as a current step', async () => {
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
    ...summary,
    groups: [
      { ...summary.groups[0], running: 1, steps: [{ ...summary.groups[0].steps[0], running: 1 }] },
    ],
  });
  mountBackground();
  await screen.findByRole('heading', { name: '智能搜索' });
  const card = within(screen.getByRole('article'));
  expect(card.getByText('处理中')).toBeVisible();
  expect(card.queryByLabelText('当前执行步骤')).not.toBeInTheDocument();
  expect(card.getByText('生成图片向量')).not.toBeVisible();
});

it('keeps disabled work on its card but excludes it from executable queue totals', async () => {
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
    ...summary,
    groups: [
      ...summary.groups,
      {
        id: 'COLOR',
        background: true,
        availability: 'DISABLED',
        queued: 60760,
        running: 0,
        failed: 0,
        completed: 0,
        approval: 0,
        waiting: [],
        steps: [],
      },
    ],
  } as never);
  mountBackground();
  await screen.findByRole('heading', { name: '代表色提取' });
  expect(screen.getByText('剩余 60760 项')).toBeVisible();
  navigate('当前任务');
  expect(screen.getByText('剩余 12 项')).toBeVisible();
  expect(screen.queryByText('剩余 60760 项')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /需要处理.*1/ })).toBeVisible();
});

it('warns about a disconnected model while in-flight work is draining and clears after recovery', async () => {
  const offline = {
    ...summary,
    embedding: 'OFFLINE',
    groups: [{ ...summary.groups[0], running: 2, waiting: [] }],
  };
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue(offline as never);
  mountBackground();
  expect(await screen.findByRole('alert')).toHaveTextContent('模型节点连接中断');
  expect(screen.getByRole('alert')).toHaveTextContent('其他处理继续');
  expect(within(screen.getByRole('article')).getByText('等待模型')).toBeVisible();
  expect(screen.queryByText('处理中')).not.toBeInTheDocument();
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
    ...offline,
    embedding: 'READY',
  } as never);
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
});

it('distinguishes model configuration faults from connection loss without exposing a server address', async () => {
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
    ...summary,
    embedding: 'DRIFTED',
  } as never);
  mountBackground();
  expect(await screen.findByRole('alert')).toHaveTextContent('模型节点配置不匹配');
  expect(screen.getByRole('alert')).not.toHaveTextContent('192.168');
});

it('loads completed history only on request and keeps live polling separate', async () => {
  mountBackground();
  await screen.findByRole('table');
  expect(api.fetchEagleTaskHistory).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '历史记录' }));
  await waitFor(() => expect(api.fetchEagleTaskHistory).toHaveBeenCalled());
  expect(screen.getByRole('button', { name: '当前任务' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '当前任务' }));
  await screen.findByRole('heading', { name: '智能搜索' });
});

it('honors server management and model warnings without rebuilding them in the page', async () => {
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
    ...summary,
    embedding: 'OFFLINE',
    modelIssue: null,
    groups: [
      {
        ...summary.groups[0]!,
        failed: 1,
        management: { canRetry: false, canPause: false, paused: false, execution: 'ALWAYS' },
      },
    ],
  });
  mountBackground();
  await screen.findByRole('heading', { name: '智能搜索' });
  const card = within(screen.getByRole('article'));
  expect(card.queryByRole('button', { name: '暂停这项工作' })).not.toBeInTheDocument();
  expect(card.queryByRole('button', { name: '重试失败任务' })).not.toBeInTheDocument();
  expect(
    screen.queryByText('模型节点连接中断，向量任务等待恢复；其他处理继续。'),
  ).not.toBeInTheDocument();
});

it('shows unscanned photo coverage and starts a durable scan in the photo scope', async () => {
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({ ...summary, groups: [] });
  const start = vi.fn().mockResolvedValue({ queued: 1201 });
  vi.mocked(api.createEagleTaskCenterApi).mockReturnValue({
    ...api.createEagleTaskCenterApi('PHOTO'),
    startEagleTaskFamily: start,
    fetchEagleTaskCenter: vi.fn().mockResolvedValue({
      ...summary,
      groups: [
        {
          id: 'FACES',
          background: true,
          unscanned: 1201,
          availability: 'ENABLED',
          queued: 0,
          running: 0,
          failed: 0,
          completed: 0,
          approval: 0,
          waiting: [],
          steps: [],
        },
      ],
    }),
  });
  mountBackground();
  const heading = await screen.findByRole('heading', { name: '人物识别' });
  const card = within(heading.closest('article')!);
  expect(card.getByText('尚未扫描')).toBeVisible();
  expect(card.getByText('未扫描 1201 张')).toBeVisible();
  expect(card.queryByText('已完成')).not.toBeInTheDocument();
  fireEvent.click(card.getByRole('button', { name: '扫描未分析照片' }));
  await waitFor(() => expect(start).toHaveBeenCalledWith('FACES'));
  expect(await screen.findByText('已加入 1201 个本地人脸分析任务')).toBeVisible();
  expect(api.updateEagleTaskPolicy).not.toHaveBeenCalled();
});
it('accepts a queued photo scan without claiming that face jobs have already been created', async () => {
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({ ...summary, groups: [] });
  const start = vi.fn().mockResolvedValue({
    id: 'face-command',
    kind: 'BACKGROUND_COMMAND',
    commandType: 'PHOTO_PEOPLE_SCAN',
    libraryMode: 'PHOTO',
    total: 1,
    completed: 0,
    running: 0,
    queued: 1,
    failed: 0,
    cancelled: 0,
    state: 'QUEUED',
    errors: [],
  });
  const photoApi = {
    ...api.createEagleTaskCenterApi('PHOTO'),
    startEagleTaskFamily: start,
    fetchEagleTaskCenter: vi.fn().mockResolvedValue({
      ...summary,
      groups: [
        {
          id: 'FACES',
          background: true,
          unscanned: 1201,
          availability: 'ENABLED',
          queued: 0,
          running: 0,
          failed: 0,
          completed: 0,
          approval: 0,
          waiting: [],
          steps: [],
        },
      ],
    }),
  };
  vi.mocked(api.createEagleTaskCenterApi).mockImplementation((mode) =>
    mode === 'PHOTO' ? photoApi : { ...photoApi, fetchEagleTaskCenter: api.fetchEagleTaskCenter },
  );
  mountBackground();
  const heading = await screen.findByRole('heading', { name: '人物识别' });
  const card = within(heading.closest('article')!);
  expect(card.getByText('尚未扫描')).toBeVisible();
  expect(card.getByText('未扫描 1201 张')).toBeVisible();
  expect(card.queryByText('已完成')).not.toBeInTheDocument();
  fireEvent.click(card.getByRole('button', { name: '扫描未分析照片' }));
  await waitFor(() => expect(start).toHaveBeenCalledWith('FACES'));
  expect(await screen.findByText('任务已加入后台队列，可在任务中心查看进度。')).toBeVisible();
  expect(card.getByRole('button', { name: '扫描未分析照片' })).toBeEnabled();
  expect(api.updateEagleTaskPolicy).not.toHaveBeenCalled();
});
it.each(['DISABLED', 'ENABLED'] as const)(
  'keeps disabled models and empty coverage honest: %s',
  async (availability) => {
    vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({ ...summary, groups: [] });
    vi.mocked(api.createEagleTaskCenterApi).mockReturnValue({
      ...api.createEagleTaskCenterApi('PHOTO'),
      fetchEagleTaskCenter: vi.fn().mockResolvedValue({
        ...summary,
        groups: [
          {
            id: 'FACES',
            background: true,
            unscanned: availability === 'DISABLED' ? 2 : 0,
            availability,
            queued: 0,
            running: 0,
            failed: 0,
            completed: 0,
            approval: 0,
            waiting: [],
            steps: [],
          },
        ],
      }),
    });
    mountBackground();
    const heading = await screen.findByRole('heading', { name: '人物识别' });
    const card = within(heading.closest('article')!);
    if (availability === 'DISABLED')
      expect(card.queryByRole('button', { name: '扫描未分析照片' })).not.toBeInTheDocument();
    else expect(card.getByText('暂无可扫描照片')).toBeVisible();
    if (availability === 'DISABLED') expect(card.getByText('服务器未启用')).toBeVisible();
    expect(card.queryByText('已完成')).not.toBeInTheDocument();
  },
);

it('allows pausing a completed category before new automatic work arrives', async () => {
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
    ...summary,
    groups: [{ ...summary.groups[0]!, queued: 0, waiting: [] }],
  });
  mountBackground();
  await screen.findByRole('heading', { name: '智能搜索' });
  fireEvent.click(screen.getByRole('button', { name: '暂停这项工作' }));
  await waitFor(() =>
    expect(api.updateEagleTaskPolicy).toHaveBeenCalledWith({ family: 'EMBEDDING', paused: true }),
  );
});

it('shows machine allocation from the admin summary without exposing deployment details', async () => {
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
    ...summary,
    compute: {
      revision: 1,
      backgroundLimit: 2,
      nodes: [
        {
          id: 'mac',
          name: 'Mac',
          accelerator: 'metal',
          enabled: true,
          health: 'READY',
          concurrency: 2,
          inFlight: 1,
          operations: ['embedding'],
        },
      ],
    },
  });
  mountBackground();
  navigate('设备与诊断');
  expect(await screen.findByText('计算设备')).toBeInTheDocument();
  expect(screen.getByText('Mac')).toBeInTheDocument();
});

describe('everyday task views', () => {
  it('renders ready scopes before the last library and never treats loading as an empty result', async () => {
    vi.mocked(api.createEagleTaskCenterApi('PHOTO').fetchEagleTaskCenter).mockImplementation(
      () => new Promise(() => undefined),
    );
    mount();
    expect(await screen.findByRole('heading', { name: '智能搜索' })).toBeVisible();
    expect(screen.getByText(/正在读取.*照片/)).toBeVisible();
    expect(screen.queryByText('当前没有进行中的任务')).not.toBeInTheDocument();
  });
  it('keeps service problems separate from runnable work and opens the correct library', async () => {
    const other = api.createEagleTaskCenterApi('WORKS');
    vi.mocked(other.fetchEagleTaskCenter).mockResolvedValue({
      ...summary,
      groups: [{ ...summary.groups[0]!, id: 'COLOR', queued: 0, failed: 2, waiting: [] }],
    });
    mount();
    await screen.findByRole('button', { name: /需要处理.*1/ });
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '代表色提取' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /需要处理.*1/ }));
    const card = within(screen.getByRole('article'));
    expect(card.getByText('作品')).toBeVisible();
    expect(card.getByText('代表色提取')).toBeVisible();
    expect(card.queryByText(/剩余/)).not.toBeInTheDocument();
  });
  it('keeps the compact preview scoped and does not fetch history or other libraries', async () => {
    mount({ onOpenCenter: vi.fn() });
    await screen.findByText('智能搜索');
    expect(api.createEagleTaskCenterApi('WORKS').fetchEagleTaskCenter).not.toHaveBeenCalled();
    expect(api.fetchEagleTaskHistory).not.toHaveBeenCalled();
    expect(operationList).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

it('shows the correct destination in quick actions, keeping paused work out of the running count', async () => {
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
    ...summary,
    settings: { ...summary.settings, mode: 'MANUAL' },
  });
  const onOpenCenter = vi.fn();
  mount({ onOpenCenter });
  fireEvent.click(await screen.findByText('已暂停 1 组任务'));
  fireEvent.click(screen.getByRole('button', { name: '调整时段' }));
  expect(onOpenCenter).toHaveBeenCalledWith({ page: 'schedule', scope: 'MATERIAL' });
  expect(screen.queryByText('正在执行')).not.toBeInTheDocument();
});

it('keeps queued work separate from running tasks', async () => {
  vi.mocked(api.fetchEagleTaskCenter).mockResolvedValue({
    ...summary,
    settings: { ...summary.settings, mode: 'ALWAYS' },
    groups: [{ ...summary.groups[0], waiting: [] }],
  });
  mount();
  await screen.findByText('等待执行');
  expect(screen.queryByText('正在执行')).not.toBeInTheDocument();
});

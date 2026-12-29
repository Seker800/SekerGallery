# 前端刷新与失效地图（Refresh map）

> 状态：现行，任务中心改动为本地候选 | 核验日期：2026-12-29 | 对应提交：基于 `2ac518b4` 的工作区改动

前端现在有五套刷新／失效机制。**先选机制，再写查询；不要在一个功能里混用多套。**
共同不变量：进度更新不得重置分页、滚动位置、选择或未保存草稿。

| 机制               | 代码入口                                                                                        | 什么时候用                                                              | 不要用来做什么                                        |
| ------------------ | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------- |
| Workspace 提交通知 | `lib/workspace-refresh.ts`、`lib/useRefreshPolicy.ts` 的 `useRefreshOnWorkspaceChanges`         | 数据库提交后按 owner／mode／能力失效查询；页面重新可见时校准            | 不要把它当业务轮询；不要用它搬运资源内容              |
| 操作回执刷新       | `components/eagle/asset-operation-refresh.ts`                                                   | 用户批量操作返回 operation 回执后，按回执局部更新列表、计数、详情和缓存 | 不要在每次进度 tick 重取整页；不要 `pages.slice(0,1)` |
| 进度观察           | `lib/useRefreshPolicy.ts` 的 `useActivityRefresh`、`useProgressQueryInterval`、`usePageVisible` | 有活动任务时 5 秒观察、停滞 10 秒；隐藏时暂停                           | 不要用于普通列表；终态后要停止完整读取                |
| 处理页轮询         | `components/eagle/useEagleProcessingUpdates.ts`                                                 | 处理／任务中心查看媒体任务进度                                          | 不要扩展到图库列表或操作回执                          |
| 手工重载           | `components/eagle/useReloadableWorkspaceData.ts`、组件内 `reload()`                             | 旧面板或局部视图没有正式查询键时的过渡方案                              | 新增功能不要继续复制；优先用 `useQuery` + 上面的机制  |

## 导入与任务中心

- 工具栏入口关闭时只订阅本地上传与操作状态。打开后读取当前图库概览，共用工作区已观察的操作列表。完整页面按图库独立显示，手动重试只请求失败查询。后台历史按需读取，不新增历史轮询。
- 上传确认首轮 250 毫秒，首轮取得进展且有后续工作时允许一次快速跟进。持续待确认时恢复 1.5 秒周期。阶段性成果通过 `refreshLibraryFirstPages` 合入活动列表首页，复用操作回执的分页保留与权限代际校验。批次完成后统一校准列表。
- 可见图片尚未就绪时，先立即读轻量更新，成功但仍未完成时在 450 毫秒和 1.2 秒后再查。随后复用 5 秒／停滞 10 秒、隐藏停查和错误退避。照片与实况组件先合并媒体字段，单项就绪可立即校准分组，密集到达时在一个图库内按秒合并。退出会话或锁定私密区时清除定时器。
- 桌面端精确匹配图库的三个只读 POST（筛选计数、媒体更新、上传会话状态），避免取消并发中的图库读取。写入、未知路径与其他非 GET 方法仍在请求前清除快照。

## 选择顺序

1. **写操作**：返回 operation 回执 → `asset-operation-refresh`；不要自己猜列表位置。
2. **别的标签页／进程提交了变化**：`useRefreshOnWorkspaceChanges`，只失效受影响能力。
3. **当前有活动进度**：`useActivityRefresh`／`useProgressQueryInterval`，终态后停。
4. **处理页自己的任务列表**：`useEagleProcessingUpdates`。
5. **以上都不适用的旧面板**：`useReloadableWorkspaceData`，并标注为过渡。

## 工作区变更

`lib/workspace-refresh-policy.ts` 集中维护变更类型与查询范围的映射、命令完成后的刷新类型和隐私清理判断。
`lib/workspace-refresh.ts` 负责订阅、重试与执行。比较快照后，四个图库共用一次缓存筛选，无变化时跳过筛选。
此处只统计筛选遍数，实际请求取决于命中的活跃查询。智能文件夹规则变化只影响规则和相关列表，普通列表保留原分页。

## 查询键耦合点

位置解析集中在 `lib/eagle-query-key-shape.ts` 的 `libraryQueryModeForOwner`、`eagleQuerySection`、`isEagleAssetListShape` 和
`eagleAssetListFilters`；消费者不要直接读 `key[3]` 或猜 `key.length`。新增查询键必须复用
`createEagleQueryKeys` 工厂，不要手工拼数组。

## 验收

- 批量操作部分失败：保留已加载分页，显示完成数与待重试项，不重置滚动。
- 进度更新：不裁剪页链、不清空选择、不覆盖元数据草稿。
- 私密撤权：清理对应数据、实体和 blob；不要只清查询键。
- 隐藏标签页：暂停轮询；恢复可见时合并校准，而不是并发重取所有查询。

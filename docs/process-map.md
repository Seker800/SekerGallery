# 进程与执行宿主（Process map）

> 状态：现行，任务中心改动为本地候选 | 核验日期：2026-12-29 | 对应提交：基于 `2ac518b4` 的工作区改动
>
> 2026-11-30：Mac/Windows 计算节点已退出；现网唯一 worker 为 2080 `nas-media`，向量由 2080 CUDA 宿主提供；表中 Mac launchd 运行路径为历史。
>
> 本文说明“代码里的进程是什么、谁启动、谁更新”。**现网实际镜像、容器和 release 以
> [current-runtime](current-runtime.md) 为准**；本文不复制动态部署状态。

| 进程            | 代码入口                                               | 常见运行位置                                                         | 启动 / 更新                                                                                                                                                                                   | 负责                                                                                 | 不负责                                                         |
| --------------- | ------------------------------------------------------ | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| API             | `apps/api/src/main.ts`                                 | Compose `api`                                                        | 构建 API 镜像；本地 `npm run start:dev --workspace @sekereagle/api`                                                                                                                           | 认证、owner／模式隔离、查询、上传受理、任务查询                                      | 不领取媒体任务、不跑后台轮询、不解码整份原图                   |
| operations      | `apps/api/src/asset-operation-executor.ts`             | Compose `operations`，与 API 同一镜像、独立进程                      | `npm run start:operations --workspace @sekereagle/api`                                                                                                                                        | 用户批量操作、上传终结、恢复、维护、查重                                             | 不提供 HTTP；不执行媒体渲染                                    |
| share-renderer  | `apps/api/src/library-share-renderer.ts`               | Compose `share-renderer`，与 API 同一镜像、独立进程（NAS）           | 同一 API 镜像，命令 `node apps/api/dist/library-share-renderer.js`                                                                                                                            | 领取 `LibraryShareRender` 分享图任务；解码/编码并发布永久 `SHARE_JPEG` 衍生图        | 不提供 HTTP；不处理图库媒体任务；不领取 business worker 的任务 |
| library-reader  | `apps/api/src/library-reader.ts`                       | Compose `library-reader`（2080 routeA）                              | 同一 API 镜像，命令 `node apps/api/dist/library-reader.js`；内部端口 3001                                                                                                                     | 可重建的内存读取投影；统计、人物数、筛选分页                                         | 不拥有业务写入、不跑模型                                       |
| business worker | `apps/worker/src/main.ts`                              | 已退出（Mac launchd 历史）；现网批量操作由 Compose `operations` 承担 | 历史路径；不再部署 Mac release                                                                                                                                                                | 历史：媒体任务；现网由 nas-media 领取                                                | 不改写已提交的业务事实；不提供 HTTP                            |
| nas-media       | `apps/worker/src/main.ts`（同一 worker，受限任务类型） | Compose `nas-media`，2080 NAS                                        | `sekereagle/worker:main-176b06e5-cuda` + `compose.media-capabilities.yml`；任务清单含缩略图、预览、成片、金字塔、颜色、探测、清除、编辑成片、视频、人脸、向量；`EAGLE_DEDICATED_MEDIA_NODE=1` | 领取缩略图/预览/成片/探测/颜色/金字塔/视频/人脸/向量/编辑成片/清理；心跳声明这些能力 | 不处理 AI 标签；不提供 HTTP                                    |
| CUDA 向量宿主   | `services/cuda-embedding/sekereagle_cuda`              | 2080 NAS 宿主机 venv，`192.168.31.175:11438`                         | 用户 crontab `@reboot` + 5 分钟 watchdog；模型/venv/token 见 current-runtime                                                                                                                  | API 文字搜索与 worker `GENERATE_EMBEDDING` 的图片/文字向量                           | 不持有数据库/S3 凭据、不领取业务队列、不解码库内原图           |
| 计算协调器      | `apps/compute-coordinator/main.mjs`、`control.mjs`     | 当前未运行（2080 无协调器；历史）                                    | `npm run start --workspace @sekereagle/compute-coordinator`；日常 `node apps/compute-coordinator/control.mjs status`                                                                          | 节点登记、策略、任务分配                                                             | 不保存图库事实、不拥有业务表                                   |
| 远程媒体节点    | `apps/worker/src/compute-*`、人脸推理包                | 当前无远程节点（Mac/Windows 已退出；历史）                           | 按计算协调器策略领取；能力与版本由节点登记                                                                                                                                                    | 有界媒体计算、人脸推理                                                               | 不直接写业务终态；结果仍走发布协议                             |
| gateway / web   | `deploy/mac/docker-compose.yml`、`apps/web`            | Compose `gateway`、`web`                                             | 2080 `compose.routeA.yml` + `compose.media-capabilities.yml`                                                                                                                                  | TLS 同源入口、静态网页                                                               | 不承载业务规则                                                 |

素材、照片、作品、临时由同一个 API 进程服务，operations 按共享图库登记装配操作执行、上传终结和恢复。媒体 worker 继续使用同一任务队列。

桌面截录屏由 Electron 主进程常驻登记快捷键，macOS 调用系统 `screencapture` 取得带显示器色彩配置的 PNG，Windows 使用 Electron 屏幕位图。在独立权限的本地窗口完成色彩转换、选区及标注。录屏仍通过当前显示器的视频轨和 MediaRecorder 分片编码，画质档位不改变音源授权或队列归属。截图完成先复制剪贴板，录屏停止后合并已编码分片。成品写入本机上传队列，桌面「临时」直接预览和拖出。原连接取得已验证主体后，经临时图库既有分片上传和 operations 终结流程发布，桌面列表看到发布回执对应的条目后使用同一张图库卡片，本机原件保留到用户显式移除。

桌面原文件拖出由主进程的 `registerOriginalDragIpc` 处理。临时图库按上传回执和当前图库读取记录复用本机原件，`OriginalDragExporter` 只下载缺项并按选择顺序交给系统。独立本机窗口使用相同的临时文件创建逻辑，无需服务端进程参与。

## 任务中心与媒体调度

网页和桌面共用上传队列和任务中心。浏览器上传位按批次轮转，服务端入库仍由独立 operations 处理。媒体 worker 在现有本地、远程媒体、向量资源池内并行领取，各自先预留槽位，执行前校验内存预算和租约。依赖失败传播与标签发现可和媒体领取重叠。地图构建每步重新核验租约，已有快照在本地媒体空闲时连续推进。没有新增进程、任务种类、接口或节点策略。细节见[后台工作](background-work.md)。

## 四条最容易混的边界

1. **Mac 业务执行器已退出**。现网只有 2080 `nas-media` 一个媒体 worker，批量操作由 `operations` 承担；Mac launchd 的 `.runtime/business-worker/releases/...` 仅是历史路径。
2. **operations ≠ library-reader**。operations 执行用户操作、上传终结、恢复和维护；
   library-reader 只提供可重建的读取投影。两者都不在 API 进程里，也都不互相替代。
3. **share-renderer ≠ nas-media**。share-renderer 只领取 `LibraryShareRender` 的交互式分享图任务，
   并发固定为 1；nas-media 领取图库媒体任务。两者不互相领取，也不共享任务种类。
4. **operations ≠ nas-media**。operations 执行用户批量操作、上传终结、恢复和维护；nas-media 是
   唯一媒体 worker，领取其 `EAGLE_PROCESSING_JOB_KINDS` 白名单（含视频、人脸与向量）。

## 后台归属规则

- API 只受理、认证、持久化意图和读取状态；耗时写入、扫描和渲染必须进独立进程／队列。
- 分享图是交互式临时工作：API 创建/读取 `LibraryShareRender` 队列，`share-renderer` 领取并渲染；
  结果发布为 `EagleAssetRendition(SHARE_JPEG)`，随后按素材生命周期删除。API 和 business worker
  都不领取分享图任务，也不解码分享图原图。
- operations 的领域服务在 API 模块中保持惰性；构造或模块生命周期不得自行启动业务定时器。
- worker 的任务种类、家族、车道和处理器版本从 `library-core` 的
  `MEDIA_TASK_DESCRIPTORS` / `MEDIA_FAMILY_RULES` 同一规则包导出；新增种类必须登记，
  不能只改 `handlers/registry.ts`。
- operations 的查询/受理已拆到 `library-operation-query.service.ts` 与
  `library-operation-admission.service.ts`，执行核心仍在 `eagle-asset-operations.service.ts`。
- 任何“后台”改动先回答：在哪个进程、谁领取、失败后如何恢复、是否会拉低前台 p95。

## 更新顺序

1. 确认目标进程和现用 release／镜像（current-runtime）。
2. 运行安全目标检查和备份；迁移先于应用切换，失败不自动降级数据库。
3. 只替换实际变化的服务；网页更新不需要重启数据库、MinIO 或独立封面容器。
4. 验收健康、真实页面、任务检查点和错误原因，再更新 current-runtime 的核验日期与证据。

### Chrome 网页采集快捷键

扩展设置页在本机独立保存修饰键并通知现有标签页。新页面通过扩展 Service Worker 仅读取修饰键，网页脚本无权读取采集令牌。手势匹配和去重由内容脚本负责，上传仍走原队列。

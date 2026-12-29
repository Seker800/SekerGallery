# 现用运行状态与交接

> 状态：现行 | 核验日期：2026-12-16（本机 Mac 客户端）、2026-12-18（服务端，北京时间） | 对应提交：本机桌面 0.1.11 基于 `bf25c6e4` 的工作区构建，API 为 `46618948`，Web 为 `2ac518b4`，nas-media 运行镜像见下表。
>
> 本文只记录现用部署事实与接手顺序。迁移过程、容量核对与取舍见
> [2080 NAS 迁移计划](plans/migration-2080-nas-2026-11-30.md)。设计边界见 [architecture](../architecture.md)，
> 进程职责见 [process-map](../process-map.md)。

## 现用状态

| 项目         | 当前值                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 图库入口     | `https://yuntai.design:8181`；**OpenWrt 路由器（192.168.31.1）上的 nginx 终止 TLS** → `192.168.31.175:8181`，**不再经过 YuntaiDesign**                                                                                                                                                                                                                                                                                                                                                                          |
| 聊天入口     | `https://yuntai.design:5173`；同一台路由器 nginx 终止 TLS → `192.168.31.89:8080`                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 应用主机     | **2080nas**（192.168.31.175，i9-9900KF 8C/16T，31 GiB，1TB NVMe）                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 数据库       | 本机命名卷 `sekereagle-nas-staging_sekereagle_postgres`，库名 `sekereagle_test`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 对象存储     | **群晖 SekerDesign**（192.168.31.146）的 MinIO，经 `sekereagle-minio-relay` 发布到 `192.168.31.146:9000`                                                                                                                                                                                                                                                                                                                                                                                                        |
| 旧栈残留     | `.146` 上旧 compose 的应用容器均已 `Exited (0)`；**旧 PostgreSQL 已于 2026-11-30 21:58 停止且 `restart=no`，数据卷 `sekereagle-nas-staging_sekereagle_postgres` 保留**，仅作回滚快照（冻结在迁移时刻），不再运行                                                                                                                                                                                                                                                                                                |
| 应用镜像 | api／operations／library-reader／share-renderer 为 `sekereagle/api:fav-46618948`，web 为 `sekereagle/web:cards-2ac518b4`（五项 healthy，正式入口 85 个文件与构建一致，就绪 200、匿名资源 401，Web 回退配置见 `maintenance/cards-2ac518b4/compose.routeA.yml.before`，API 回退配置见 `maintenance/fav-46618948/compose.routeA.yml.before`），nas-media 实测为 `sekereagle/worker:main-be9233f9-cuda`，本次未切换；postgres 为 `pgvector/pgvector:0.8.6-pg16`，gateway 与本地 minio 中继使用 `nginx:1.31-alpine` |
| 容器         | 新机 9 个：api、operations、library-reader、share-renderer、web、gateway、nas-media、postgres、minio（本地 TCP 中继，转发到群晖 MinIO）                                                                                                                                                                                                                                                                                                                                                                         |
| 批量操作内存 | operations 容器上限 1 GiB（2026-11-30 由 768 MiB 调高；调高前实测常驻 681.8 MiB／768 MiB＝88.78%，主机 31 GiB 余量充足）                                                                                                                                                                                                                                                                                                                                                                                        |
| 备份         | 2026-12-18 生产切换前的 PostgreSQL 自定义格式备份保存在 `maintenance/fav-46618948/gallery.before.dump`，通过 `pg_restore -l` 校验。当前未恢复自动备份                                                                                                                                                                                                                                                                                                                                               |
| 向量服务     | **CUDA（2080 Ti，fp16，端口 11438）**；心跳 `embedding=READY`；Mac MLX 已停机并禁用开机启动，详见下文                                                                                                                                                                                                                                                                                                                                                                                                           |
| 媒体能力     | 语义搜索已恢复。2026-12-18 核验时视频转码关闭，任务清单未含人脸分析                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 计算节点     | Mac 与 Windows 均已退出图库；计算协调器不再运行                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 证书         | ZeroSSL，`CN=yuntai.design`，有效期至 2027-02-24 23:59:59 UTC（2026-11-26 起）；自动续期在 `.89` 上由 `acme-sh-syno` 执行                                                                                                                                                                                                                                                                                                                                                                                       |
| 计数         | 从运行检查点读取，本文不维护动态值（本次迁移基线：MATERIAL 64,973、PHOTO 58,909、合计 133,117）                                                                                                                                                                                                                                                                                                                                                                                                                 |

## 本机 Mac 桌面端

`/Applications/SekerGallery.app` 运行 arm64 0.1.11，使用本机临时签名。已核对签名完整性、运行进程、外网连接、已登录的临时列表和截图查看器。安装包内 `Contents/Resources/app.asar` 的 SHA-256 为 `5fa02a1f5f2edab4192d45054010db05f71543eb385cbbb01fe6a5c5048b59b3`。本机拖出验证见[性能预算](performance-budget.md)。本次只替换这台 Mac 的应用，未变更服务端或公开下载包。

可回退的 0.1.10 应用保存在 `~/SekerEagle-client-backups/SekerGallery-0.1.10-20261216-before-local-drag.app`，已核验签名完整性和原包一致性，`app.asar` 的 SHA-256 为 `e90b7a95e94499d1d7ebbed8dffc85c11b35f67c2da88083fcb2581bb598a02f`。回退时先正常退出，再替换应用包，保留用户配置和本机原件目录。

## 网页编辑器关闭确认移除（2026-12-06）

- web 镜像更新为 `sekereagle/web:main-9cb8ecfd`（源码提交 `9cb8ecfdb7c5398eec7bc68a14de71dc28446d3f`）；其余服务镜像与容器未变，web 容器 healthy、0 重启，`/api/health/ready` 返回 200。
- 线上首页 SHA-256 `720393a113fcbca29314edac74c741db3207eed8b1a3edc58300b47b260b9429`、`assets/PhotoEditor-DxivVqdX.js` SHA-256 `eb601e61ee6e804c2f7f127c20c7558a6b386aa2c58a0aea73ffdc15bd9eb59b`，与本机固定测试图库已做关闭流程验收的构建逐字节一致。
- 行为：有草稿时关闭编辑器先补写未落盘草稿再退出，不再弹确认框；写入失败留在编辑器并提示重试。无草稿保存的开发测试页仍保留放弃修改确认。
- 回退：`cp maintenance/main-9cb8ecfd/compose.routeA.yml.before compose.routeA.yml && docker compose -f compose.routeA.yml up -d --no-deps web`；NAS 记录与构建上下文在 `maintenance/main-9cb8ecfd/`。

## 分享渲染提速（2026-12-07）

- 代码提交 `facd5de2`；API 镜像 `sekereagle/api:main-facd5de2`（linux/amd64）在本机构建，`npm run test:api-image` 通过（产物逐字节一致、隔离启动、迁移、readiness 200、匿名 401、独立执行器优雅退出 0）。
- 变更：分享渲染的 HEIC 中间文件由 PNG 改无损 TIFF，JPEG 编码由 mozjpeg 改快速编码，可重试失败等待 5 秒改 1 秒并在失败时记录错误码。
- 部署：镜像 `docker save | gzip | ssh` 到 2080nas `docker load`；`compose.routeA.yml` 的 5 处 api tag 更新为 `main-facd5de2`，仅执行 `docker compose up -d --no-deps share-renderer`。api／operations／library-reader 容器未重建，继续运行 `main-5a67e72f`。
- 验证：新容器 healthy、0 重启、心跳新鲜；在同一容器内用生产的 3072×4096 HEIC 原图跑基准，整图渲染 3.54 秒 → 0.48 秒，输出 1,648,240 字节。未验证：真实手机分享全流程（安卓 0.9.40 安装后由用户操作）。
- 回退：`cp maintenance/main-facd5de2/compose.routeA.yml.before compose.routeA.yml && docker compose -f compose.routeA.yml up -d --no-deps share-renderer`；旧镜像 `sekereagle/api:main-5a67e72f` 仍在 NAS。

## 拉直裁剪范围修复（2026-12-09）

- 代码提交 `261cb1ed`；web 镜像 `sekereagle/web:main-261cb1ed`（linux/amd64，nginx 1.31.7，74,034,520 字节）。
- 变更：拉直后裁剪可移动与可缩放范围按旋转后照片的真实多边形计算；原实现把范围限制在居中的内接矩形，照片四边附近可裁剪却到不了、拖到隐形边界会停住。导出仍保证不出现空白角，草稿参数（cropX/cropY 0..1）格式不变。
- 构建与部署：本机与 2080nas 当前均无法访问 Docker Hub（registry TLS 超时，amd64 manifest 拉取失败），未能在本机执行完整 `apps/web/Dockerfile` 的 node 构建阶段；按该 Dockerfile 相同步骤（library-core → photo-render-core → web）构建静态产物，用 2080nas 现用的 `nginx:1.31-alpine`（amd64，导出后本机加载）与仓库 `apps/web/nginx.conf` 组装最终镜像。镜像经 `docker save | ssh | docker load` 到 2080nas，`compose.routeA.yml` 仅 web tag 改为 `main-261cb1ed`，`docker compose up -d --no-deps web`。
- 验证：web 容器 healthy、0 重启；`/api/health/ready` 返回 200；线上 `index.html` SHA-256 `fb315faaff42241f3ba41ffe2ebb144b1b27cbb382d3b325f46490153fd78e0e`、`assets/PhotoEditor-Dafzpie8.js` SHA-256 `5f73663e179b0284e1e9732b9a4416b81fb82ee2cb2b0ee5012fdea6028f0d24`，与镜像内文件及本机构建逐字节一致；匿名访问生产首页 200、登录页正常渲染（匿名会话探测返回 401 属预期）。
- 未验证：登录后的生产编辑操作未由自动化执行（无生产账号）；裁剪行为已在本机开发页用真实鼠标与触摸验证，生产资源与验证构建逐字节一致。
- 回退：`cp maintenance/main-261cb1ed/compose.routeA.yml.before compose.routeA.yml && docker compose -f compose.routeA.yml up -d --no-deps web`；旧镜像 `sekereagle/web:main-9cb8ecfd` 仍在 NAS。

## 边缘入口（2026-11-30 切换）

公网 TLS 已从 YuntaiDesign 迁到 OpenWrt 路由器（Intel N100，16 GiB）。入口链路：

```
公网 :8181 / :5173 → 路由器 nginx（TLS 终止 + 限流）├→ 2080 NAS 图库
                                              └→ .89 聊天前端 8080
```

- 路由器装 `nginx-full 1.30.7`，配置 `/etc/nginx/nginx.conf`；证书 `/etc/nginx/certs/yuntai.{crt,key}`（600），自 `.89` 的 DSM 证书目录复制。
- 登录限流：`limit_req_zone ... rate=10r/m`，`burst=5 nodelay`，仅作用于 `location = /api/auth/login`。实测连发 12 次，第 7 次起返回 429。
- 防火墙：新增 `r_gallery_tls`、`r_chat_tls`（WAN → 本机 8181／5173 ACCEPT）；原 DNAT `pf_sekereagle_nas`、`pf_sekerchat` 置 `enabled='0'`。
- 备份：路由器 `/etc/config/firewall.before-cutover-20261130`、`/etc/nginx/nginx.conf.before-cutover-20261130`。
- `nginx` 已设为开机自启。

**回滚**：`uci set firewall.pf_sekereagle_nas.enabled='1'; uci set firewall.pf_sekerchat.enabled='1'; uci commit firewall; /etc/init.d/firewall reload`，再停用路由器 nginx。`.89` 上原配置未改动。

**入口加固补丁（2026-11-30 晚）**：5173 与 8443 补 `proxy_request_buffering off`（此前只有图库有，聊天与群晖上传的请求体会先落到 `/var` → tmpfs）；5173 补 `proxy_read_timeout/send_timeout 600s`（默认 60s 会掐断空闲 WebSocket，日志已有 101 升级）；`client_body_temp_path` 指到磁盘 `/opt/nginx-body`，任何缓冲不再进内存盘。三处 `X-Forwarded-For` 统一改为覆盖式 `$remote_addr`，与 `apps/api/src/proxy-trust.test.ts` 的网关约定一致（该测试禁止 `proxy_add_x_forwarded_for`）。

**入口日志与封禁（2026-11-30 晚）**：nginx 的 `access_log`／`error_log` 已从 `/var/log/nginx`（`/var` → `/tmp`，内存盘，重启即失）改到 `/opt/logs/nginx/`（磁盘）。装 `logrotate 3.22.0`（**依赖 `libpopt0` 需手动补装，否则报 `poptStrerror` 符号缺失**），配置 `/etc/logrotate.d/nginx`：每天轮转、保留 14 份、压缩、`postrotate` 重载 nginx；cron `0 3 * * *` 执行。装 `fail2ban 1.1.0`，filter `/etc/fail2ban/filter.d/nginx-login.conf`（正则用 `\[[^]]*\]`，`[^]]+` 在此版本不匹配），jail `/etc/fail2ban/jail.d/nginx-login.local`：`POST /api/auth/login` 返回 401／403／429 累计 20 次／10 分钟即封 1 小时，action 为 `iptables-allports`（iptables-nft，落到独立 `table ip filter`），`ignoreip` 含 `127.0.0.1/8`、`::1`、`192.168.31.0/24` 以免锁死内网。**已端到端实测**：灌入 20 条失败行后 `Currently banned` 变为 1、`iptables -S` 出现该 IP，解封后规则消失。**未做手机推送告警**（用户要求暂缓）。

**入口加固（2026-11-30）**：路由器 nginx 增加 `server_tokens off`、请求头／体／发送超时收紧、`limit_conn 100/IP`、未知 Host 返回 444（8181／5173 各加 default_server）、扫描路径（`/wp-admin`、`/.env`、`/.git`、`/phpmyadmin`、`*.php` 等）返回 444。**媒体与普通 API 不限流**，只有 `/api/auth/login` 有 10r/m（burst 5）。另装 `banip 1.9.2`，订阅 spamhaus／dshield／firehol1／bruteforceblock 四个高可信度恶意 IP 库，约 6000 条，挂在 `inet banIP` 表的 prerouting／input／forward 上。备份：`nginx.conf.before-hardening-20261130`、`banip.bak-20261130`。未做登录失败推送告警（用户要求略过）。

**DSM 管理界面也已走路由器（2026-11-30）**：新增 `dsm.yuntai.design` → 路由器 `8443` → `https://192.168.31.89:5001`（`proxy_ssl_verify off`）。该域名只在内网 dnsmasq 解析到 `192.168.31.1`，**没有公网 A 记录**，不对外暴露。证书重签为同时覆盖 `yuntai.design` 与 `dsm.yuntai.design`。群晖 `.89` 上的 `acme-sh-syno` 容器已 `stop` 并改为 `restart=no`，群晖不再维护自己的证书；访问群晖请用 `https://dsm.yuntai.design:8443`，不要再用 `https://192.168.31.89:5001`（证书到期后会有警告）。

**证书续期已在路由器上（2026-11-30 完成）**：装 `acme-acmesh 3.1.3` + 手动补 `dnsapi/dns_ali.sh`（OpenWrt 包未内置），凭据存于 `/etc/acme/ali.env`（600）并由 acme.sh 写入 `/etc/acme/account.conf`。用阿里云 DNS-01 签发 Let's Encrypt ECC 证书，`--install-cert` 写入 `/etc/nginx/certs/` 且 `--reloadcmd /etc/init.d/nginx reload`。续期由 `/etc/crontabs/root` 每日调用 `acme.sh --cron`（原 OpenWrt 自带 `acme` 服务的 cron 已替换，它管的是另一套 UACME 配置）。已用 `--cron` 实测：识别到下次续期为 2026-12-29 并正确跳过。**HTTPS 生命周期不再依赖 `.89`。**

## 部署形态

- 应用与数据库集中在 2080 NAS，对象存储留在群晖。这是**有意为之**：对象存储合计约 1.86 TB，新机可用空间 837 GB，装不下。
- 新机通过一个名为 `minio` 的本地 TCP 中继容器访问群晖 MinIO，原因是运行目标校验只允许 `minio` 等固定主机名，禁止裸 IP，而网关用 Docker DNS 解析。
- 群晖上的 `sekereagle-minio-relay` 把 MinIO 发布到局域网 `9000`；该端口只在内网有效，**不要在路由器上映射到公网**。

## 进程入口

进程职责与代码入口未变，仍见 [process-map](../process-map.md)：

| 进程           | 入口                                       | 说明                                                                                               |
| -------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| API            | `apps/api/src/main.ts`                     | HTTP 认证、查询、受理                                                                              |
| operations     | `apps/api/src/asset-operation-executor.ts` | 批量操作、上传终结、恢复、维护                                                                     |
| library-reader | `apps/api/src/library-reader.ts`           | 独立读取宿主，内部端口 3001                                                                        |
| share-renderer | `apps/api/src/library-share-renderer.ts`   | 分享图按需渲染                                                                                     |
| nas-media      | `apps/worker/src/main.ts`                  | 本机媒体任务：缩略图、预览、成片、金字塔、颜色、探测、清除、编辑成片、视频转码、人脸分析、向量生成 |

## 媒体能力恢复（2026-11-30）

2026-12-18 实测 nas-media 仅使用 `compose.routeA.yml`，已包含向量生成。视频转码和人脸分析未启用。下列为此前使用 [compose.media-capabilities.yml](../../deploy/nas/compose.media-capabilities.yml) 时的验证记录。

- **视频转码**：`EAGLE_VIDEO_TRANSCODING_ENABLED=true`。PHOTO 模式的“视频”任务类别按用户要求解除暂停；9 个积压的视频预览任务全部完成，当前 revision 的 `video/mp4` 产物均为 READY，失败 0；抽检对象经 MinIO HEAD 通过（1,621,969 字节）。26 个 MATERIAL 视频没有 PREVIEW，按既有 `getEagleVideoContentUrl` 规则直接播放原始 MP4；另有 20 个 PHOTO 视频没有任何处理任务记录，需要时单独补任务，不在本次范围。
- **人脸分析**：worker 通过命名卷 `sekereagle-photo-face` 挂载 Python 3.11 + `opencv-python-headless 4.10.0.84` + `numpy 1.26.4` 到 `/opt/photo-face`（只读）；`/home/seker/photo-face/models` 只读挂载到 `/models`。模型 SHA-256：
  - `yunet.onnx` = `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`
  - `sface.onnx` = `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79`
    心跳 `faces=true`，`jobKinds` 含 `ANALYZE_PHOTO_FACES`；单张真实照片任务已完成（0.6 秒，该照片未产生人脸记录），公开样本单张检出 1 张脸。新 PHOTO 上传会自动排人脸任务。未执行全库历史补扫：现有 13,137 条人脸记录但只有 3,529 条当前模型任务行，全库扫描会把约 5.5 万张照片重新排队，需要单独确认。
- **语义搜索**：已迁到 2080 的 CUDA 服务（见下节）；AI 打标已退役。

如需恢复视频与人脸能力，先核对叠加文件的镜像版本（当前与在用版本不同），再使用双文件部署：

```sh
ssh 2080nas 'cd ~/sekereagle && docker compose -f compose.routeA.yml -f compose.media-capabilities.yml up -d nas-media'
```

回退：只带基础文件重建即可移除本机视频/人脸能力，命名卷、模型目录与任务数据保留：

```sh
ssh 2080nas 'cd ~/sekereagle && docker compose -f compose.routeA.yml up -d nas-media'
```

## 语义搜索迁移（2026-11-30）

Mac 的 MLX 已停机并禁用开机启动；语义搜索改由 2080 NAS 的 CUDA 服务生成向量。现有 120,911 条有效图片向量保留复用，**未做全库重算**。

- **服务**：`services/cuda-embedding` 的 CUDA 后端以 fp16 跑在 RTX 2080 Ti（`torch 2.13.0+cu130`，CUDA 13），模型 `Qwen/Qwen3-VL-Embedding-2B`、修订 `9f2f7e710d6d81056aa5c0a4f04764fec6bb7bda`、1024 维；权重 SHA-256 `c73fa9caeddeb3ff831d46c085a7a5708343248ca777e90f2d486964464509c1`，清单 16 个文件校验通过。宿主机 venv `/home/seker/cuda-embedding/venv`，模型 `/home/seker/cuda-embedding/model`，token `/home/seker/cuda-embedding/token`（600），监听 `192.168.31.175:11438`，容量 3、批大小 4。
- **必要参数**：`TORCH_DISABLE_NATIVE_JIT=1`。PyTorch 2.13 的 Triton 内核会现场编译需要 `Python.h` 的 C 模块，系统未装 python3-dev；该开关让 `bmm` 回退到普通 CUDA 路径。用户 crontab 的 `@reboot` 和每 5 分钟巡检均按 Python 命令行前缀匹配进程，使用同一把 `flock` 锁防止并发启动。
- **接线**：`api` 与 `nas-media` 的 `MLX_EMBEDDING_URL` 均为 `http://192.168.31.175:11438`；worker 原先为空的 `MLX_EMBEDDING_TOKEN` 已从项目 `.env` 补上，与 API 使用同一 token。`nas-media` 的任务清单已加回 `GENERATE_EMBEDDING`。
- **部署核验（2026-12-18）**：仅使用 NAS 主文件 `~/sekereagle/compose.routeA.yml` 重建 api 和 nas-media（镜像见顶部），两者均从项目 .env 读取必填凭据，重启策略为 `unless-stopped`。旧主文件指向已停用的协调器和 Mac，不能直接复用。变更前主文件与 crontab 备份在 NAS 的 `maintenance/vector-20261218/`。
- **资格证据（实测）**：
  - 100 张随机真实照片：与库内 Mac 旧向量最差余弦 `0.998305`、平均 `0.99916`、0 失败、单张 `0.426s`。
  - 20 个中文搜索词：对 120,911 条有效图片向量做前 20 名排序，Mac 旧查询与 CUDA 新查询最少重合 `19/20`、平均 `19.65/20`、第一名 `19/20` 一致。
  - 当年 3090 对照为最差余弦 `0.98248` 且排名门禁不通过；本次明显更好，故复用旧向量。
- **任务**：121 条待处理 `GENERATE_EMBEDDING` 全部完成，新增 121 条当前空间 READY 向量；本次新增失败 0。2 条 2026-11-16 的 `DEPENDENCY_FAILED` 历史失败保留。
- **回退**：停 CUDA 服务；把 `api`/`nas-media` 的 `MLX_EMBEDDING_URL` 改回 Mac `192.168.31.139:11435`；worker token 设为 Mac `.env` 的 token；在 Mac 上 `launchctl enable` 后 `bootstrap` MLX。旧向量未改写，回退不需要重算。
- **验证**：浏览器实际搜索已由用户确认正常（2026-11-30 21:44）。2026-12-18 容器重建后用 API 中文查询和 worker 图片分别生成 1024 维向量。停止 CUDA 进程并手动执行巡检命令后恢复，再次执行仍为单实例，API 中文向量复测通过，worker 客户端 READY。未重启整机。

## 核验命令

```sh
ssh 2080nas 'cd ~/sekereagle && docker compose -f compose.routeA.yml ps'
ssh 2080nas 'docker exec sekereagle-nas-staging-api-1 node -e "fetch(\"http://127.0.0.1:3000/api/health/ready\").then(async r=>console.log(r.status, await r.text()))"'
curl -s -o /dev/null -w '%{http_code}\n' https://yuntai.design:8181/
ssh SekerDesign '/usr/local/bin/docker ps --filter name=sekereagle --format "{{.Names}}\t{{.Status}}"'
```

不要输出整个 Env 或展开后的 Compose 配置；不读取密码、令牌或私钥。

## 回退

1. 停新机栈：`ssh 2080nas 'cd ~/sekereagle && docker compose -f compose.routeA.yml down'`
2. 启动群晖原有 11 个容器：`docker start sekereagle-nas-staging-{gateway,api,web,operations,library-reader,share-renderer,nas-media,compute-coordinator,business-worker-relay}-1`
3. 在 `.89` 上把 `sites-available/4a8941c3-478f-4a19-8fc8-9576082d118d.w3conf` 第 187 行改回 `proxy_pass http://192.168.31.146:8181;`，`sudo /usr/bin/nginx -t && sudo /usr/bin/nginx -s reload`
4. 群晖旧 postgres／minio 一直保留，无需恢复数据

**注意**：该 `.w3conf` 由 DSM 依据内部数据库生成。若在 DSM 界面编辑并保存这条反向代理规则，目标会被数据库旧值 `.146` 覆盖，必须同时把界面里的目的地改成 `.175`。

## 遗留事项

- **备份未重建**，是当前最大缺口；最近一次全量对象备份为 2026-10-18。
- 群晖上旧图库的 11 个容器保持停止状态作为回退通道，稳定后可再决定是否清理。
- **群晖容器日志驱动（已排查并清理）**：群晖 Container Manager 的默认 Docker 日志驱动是 `db`（实测 `docker info` 为 `LoggingDriver: db`），它把容器 stdout 全部写入 `log.db` 并由日志中心聚合。2026-11-30 迁移期间，临时用 `docker run` 起的拷贝容器未指定日志驱动，tar 的二进制输出被当成日志灌入，23 分钟内写入约 1,390 万条、数据库涨到 9.5 GB，随后 `logrotate` 用单线程 `xz` 压缩它，把 4 线程的群晖压到负载 15。已删除轮转归档与半成品压缩包共 12 GB，活动日志库现为 26 MB。
  **规矩**：在群晖上临时起容器一律加 `--log-driver=none`；长期服务在 Compose 里写 `json-file` + `max-size`（本项目一直如此，所以图库容器从未触发）。
- **两台群晖的 DSM 公网入口均已关闭（2026-11-30）**：OpenWrt 规则 `pf_ds1552new`（WAN 5003 → `192.168.31.146:5003`）、`pf_yuntai_design`（WAN 5000 → `.89:5000`）、`pf_company_https`（WAN 5001 → `.89:5001`）均置 `enabled='0'`；防火墙配置备份在路由器 `/etc/config/firewall.bak-20261130` 与 `firewall.bak-20261130-2`，两次 `fw4 check` 通过后重载，nft 规则集中 5000／5001／5003 的 DNAT 已消失，图库 8181 返回 200。
  此前 `.146` 入口在约 25 小时内被 657 个公网 IP 尝试登录 19,979 次（目标账号 `admin`／`office`／`test1` 均真实存在），未发现成功登录。
  恢复单条：`uci set firewall.<section>.enabled='1'; uci commit firewall; /etc/init.d/firewall reload`。
- 路由器上仍开放：`5173`（SekerChat）、`8181`（图库）。`9000` 于 2026-11-26 停用；`8092`（百度云，`baiduapp`）已于 2026-11-30 关闭（规则 `pf_company_baidu` 置 `enabled='0'`，防火墙备份 `firewall.bak-20261130-3`），并停止并删除了 `.89` 上的 `baiduapp` 容器；该套件仍安装但处于停止状态，重启后是否自动拉起未验证。`.89` 上的 SekerChat 容器（frontend／backend／minio／postgres）与 `acme-sh-syno` 未受影响。
- **2026-11-30 公网暴露面收敛完成**：`pf_sekereagle`（WAN 8180 → Mac `.139`，图库搬到群晖后遗留的死转发）置 `enabled='0'`，备份 `firewall.bak-20261130-4`。运行时 `nft` 的 DNAT 链现只剩 `5173 → .89:5173` 与 `8181 → .89:8181` 两条。
  同次核实：`upnpd` 未配置、无 DMZ、WAN zone `input=REJECT`、forward 链 `policy drop` 且除 IPSec／ISAKMP 外无额外放行（IPv6 入站同样被默认丢弃）。即公网可达的服务只有 Chat 与图库。
- 2080 NAS 的 `unattended-upgrades` 处于启用状态，夜间升级或重启会导致短暂中断（容器为 `unless-stopped`，会自行恢复）。

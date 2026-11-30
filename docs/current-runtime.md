# 现用运行状态与交接

> 状态：现行 | 核验日期：2026-11-30 16:20（北京时间） | 对应提交：API `5a67e72f`、web `22b9e92b`、worker `176b06e5`
>
> 本文只记录现用部署事实与接手顺序。迁移过程、容量核对与取舍见
> [2080 NAS 迁移计划](plans/migration-2080-nas-2026-11-30.md)。设计边界见 [architecture](../architecture.md)，
> 进程职责见 [process-map](../process-map.md)。

## 现用状态

| 项目 | 当前值 |
| --- | --- |
| 图库入口 | `https://yuntai.design:8181`；OpenWrt 端口映射 → YuntaiDesign（192.168.31.89）DSM 反向代理终止 TLS → 2080 NAS 网关 |
| 应用主机 | **2080nas**（192.168.31.175，i9-9900KF 8C/16T，31 GiB，1TB NVMe） |
| 数据库 | 本机命名卷 `sekereagle-nas-staging_sekereagle_postgres`，库名 `sekereagle_test` |
| 对象存储 | **群晖 SekerDesign**（192.168.31.146）的 MinIO，经 `sekereagle-minio-relay` 发布到 `192.168.31.146:9000` |
| 应用镜像 | api／operations／library-reader／share-renderer `sekereagle/api:main-5a67e72f`；web `sekereagle/web:main-22b9e92b`；nas-media `sekereagle/worker:main-176b06e5`；postgres `pgvector/pgvector:0.8.6-pg16`；gateway 与本地 minio 中继 `nginx:1.31-alpine` |
| 容器 | 新机 9 个：api、operations、library-reader、share-renderer、web、gateway、nas-media、postgres、minio（本地 TCP 中继，转发到群晖 MinIO） |
| 备份 | **未重建**。原 `scripts/backup/backup.py` 校验的是旧 Mac 部署的容器名，对现网无效，当前没有自动备份 |
| 向量服务 | **已暂停**（Mac 上的 MLX，端口 11435）。语义搜索降级为名称／标签搜索；worker 已不再领取 `GENERATE_EMBEDDING` |
| 计算节点 | Mac 与 Windows 均已退出图库；计算协调器不再运行 |
| 证书 | ZeroSSL，`CN=yuntai.design`，有效期至 2027-02-24 23:59:59 UTC（2026-11-26 起）；自动续期在 `.89` 上由 `acme-sh-syno` 执行 |
| 计数 | 从运行检查点读取，本文不维护动态值（本次迁移基线：MATERIAL 64,973、PHOTO 58,909、合计 133,117） |

## 部署形态

- 应用与数据库集中在 2080 NAS，对象存储留在群晖。这是**有意为之**：对象存储合计约 1.86 TB，新机可用空间 837 GB，装不下。
- 新机通过一个名为 `minio` 的本地 TCP 中继容器访问群晖 MinIO，原因是运行目标校验只允许 `minio` 等固定主机名，禁止裸 IP，而网关用 Docker DNS 解析。
- 群晖上的 `sekereagle-minio-relay` 把 MinIO 发布到局域网 `9000`；该端口只在内网有效，**不要在路由器上映射到公网**。

## 进程入口

进程职责与代码入口未变，仍见 [process-map](../process-map.md)：

| 进程 | 入口 | 说明 |
| --- | --- | --- |
| API | `apps/api/src/main.ts` | HTTP 认证、查询、受理 |
| operations | `apps/api/src/asset-operation-executor.ts` | 批量操作、上传终结、恢复、维护 |
| library-reader | `apps/api/src/library-reader.ts` | 独立读取宿主，内部端口 3001 |
| share-renderer | `apps/api/src/library-share-renderer.ts` | 分享图按需渲染 |
| nas-media | `apps/worker/src/main.ts` | 本机媒体任务：缩略图、预览、成片、金字塔、颜色、探测、清除、编辑成片 |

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
- DSM 的 `/volume1/@tmp/log.db.1` 曾增长到 9.5 GB，`logrotate` 会用 `xz -3` 压缩它并占满 4 线程 CPU；该进程已被手工终止，根因未查。
- 2080 NAS 的 `unattended-upgrades` 处于启用状态，夜间升级或重启会导致短暂中断（容器为 `unless-stopped`，会自行恢复）。

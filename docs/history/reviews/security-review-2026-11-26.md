# 安全审查（2026-11-26）

> 状态：历史记录 | 核验日期：2026-11-26 | 对应提交：`28f7aa09`
>
> 范围：API、operations、worker、reader、share-renderer、compute-coordinator、MCP、Web、Electron、Android、浏览器扩展、部署 compose/网关、备份与 CI。只读审查，未修改代码、未重启服务、未连接数据库；仅对本机/局域网可达的线上入口做了少量无凭据 GET 与安全头检查。
>
> 现用部署事实以 [current-runtime](../../current-runtime.md) 为准；既有待办见 [security-hardening-todo](../../security-hardening-todo.md)，本文不重复其已完成项。

## 结论

这轮没有找到**可直接利用的未认证拿权、跨 owner 读写、路径穿越、命令注入、SQL 注入或服务端 SSRF**。认证主体推导 owner、跨 owner 404、对象键 owner 前缀、媒体 MIME 以内容检测为准、子进程 `execFile` 无 shell、上传/读取侧复查这些核心边界是成立的。Electron 的 `contextIsolation + sandbox + nodeIntegration=false`、MCP 的只读边界与 PAT 文件校验也做得比多数自托管项目扎实。

真正需要担心的是**运行姿态**，不是单点代码漏洞：

1. **备份是明文的**，里面同时有完整 `.env`、数据库、口令哈希和全部照片。拿到一份备份 = 拿到这个实例的全部密钥和数据。
2. **公网登录只有口令**。没有 MFA、没有认证审计；按邮箱的内存退避存在，但换邮箱、重启进程、多实例都可绕过，登录接口还能被匿名用来消耗 bcrypt CPU。
3. **计算/媒体节点链路是明文 HTTP + 长期静态 bearer**。照片字节和节点 token 会横穿局域网；节点被攻陷或链路被劫持时，照片预览、向量、人脸结果都没有真实性绑定。
4. **纵深防御偏薄**：CSP 只是 Report-Only、没有 HSTS、主栈容器没有 `cap_drop`/`no-new-privileges`、镜像只用可变 tag。
5. **没有应用层审计与告警**。被爆破、被撞库、PAT 被使用、管理员改密，事后都没有可检索的应用日志。

一句话：代码本身不好打；真正会被 AI 渗透或人工攻击先命中的，是公网口令入口、NAS 上的明文备份、以及受信局域网里的明文计算链路。

## 一、对外攻击面（扫描器第一眼会看到什么）

| 入口                                              | 现状                                                                                                                                        | 判断                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `https://yuntai.design:8181/`                     | HTTPS、证书有效（ZeroSSL，至 2027-02-24）、`X-Content-Type-Options`/`X-Frame-Options`/`Referrer-Policy` 有、CSP 为 Report-Only、**无 HSTS** | 可公网访问的主入口                        |
| `POST /api/auth/login`                            | 仅 Origin 校验 + 口令；无 MFA、无验证码、无全局并发限制                                                                                     | 最高概率入口                              |
| `GET /api/eagle/assets`、`/api/auth/me`           | 匿名 401（实测）                                                                                                                            | 正常                                      |
| `POST /api/security/csp-report`                   | 匿名 204、不落盘、无处理                                                                                                                    | 仅可被刷流量，低                          |
| `GET /api/health`、`/api/health/ready`            | 匿名 200，ready 会查 DB + S3（5 秒缓存）                                                                                                    | 正常运维面                                |
| `GET /api/desktop/bootstrap`                      | 需受信 Origin，返回 `deploymentId`                                                                                                          | 非秘密，低                                |
| `GET /api/eagle/assets/:id/content` 等媒体        | 需浏览器会话；跨 owner 404；非白名单 MIME 走 attachment                                                                                     | 设计正确                                  |
| MinIO `9000/9001`、Postgres `5432`、reader `3001` | 未发布宿主端口；gateway 默认只绑 `127.0.0.1:8180`                                                                                           | 正常                                      |
| `8180` 端口                                       | 从本机可达、TCP 可连但非 HTTP、无响应                                                                                                       | **需确认是否为旧入口/其他服务，能关则关** |

实测响应头（生产入口）：有 `X-Content-Type-Options`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`，CSP 为 `Content-Security-Policy-Report-Only`（gateway 与群晖反代各注入一份，后者不带 `report-uri`），**没有 `Strict-Transport-Security`**，也没有 `Server`/`X-Powered-By` 版本信息。

Origin 校验实测：`Origin: https://yuntai.design:8181` → 400（通过校验后进入 DTO 校验）；`Origin: https://evil.example` 和无 Origin → 403 `ORIGIN_REJECTED`。这一层工作正常。

## 二、发现清单

严重度按“被利用后的影响 × 现实前提”排，不按修复难度排。

| ID   | 级别 | 发现                                                                                                              | 状态                                 |
| ---- | ---- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| H-1  | 高   | 备份明文包含完整 `.env`、`pg_dumpall` 口令哈希、数据库与全部对象                                                  | 确认                                 |
| H-2  | 高   | 公网登录只有单因素口令；无 MFA、无认证审计；退避可绕过；bcrypt 可被匿名消耗                                       | 确认（入口）/ 能力缺失               |
| H-3  | 高   | 计算/媒体节点明文 HTTP + 静态 bearer；照片字节过 LAN；节点结果无真实性绑定                                        | 确认（代码与文档均承认“受信局域网”） |
| M-1  | 中   | CSP 仅 Report-Only；无 HSTS                                                                                       | 确认                                 |
| M-2  | 中   | 主栈容器无 `cap_drop`/`no-new-privileges`/`read_only`，全部同一 bridge；镜像未固定 digest；构建期用 `npm install` | 确认                                 |
| M-3  | 中   | reader 单一共享 bearer，`scope.ownerId` 由请求体给出，持 token 可读任意 owner；无 mTLS/调用方身份                 | 确认（需 token 泄露）                |
| M-4  | 中   | 浏览器扩展用 `credentials:'include'` 抓取页面上的任意 `http(s)` URL                                               | 确认                                 |
| M-5  | 中   | 标签/标签组删除与若干 update 只按 `id` 落库；边界门禁允许“只写 libraryMode”通过                                   | 确认（当前不可直接利用）             |
| M-6  | 中   | 上传预签名只签 partNumber，不绑定分片字节；声明大小只在 complete 校验                                             | 确认（资源面）                       |
| M-7  | 中   | `lastError`/`errorMessage` 原样存库并回传，可能带内部 endpoint/约束名                                             | 确认（低敏）                         |
| M-8  | 中   | 上传发起时冻结 `includePrivate`，完成/替换阶段不按当前授权复查                                                    | 确认（同 owner）                     |
| M-9  | 中   | Mac MLX 监听 `0.0.0.0:11435`，bearer 走明文 HTTP                                                                  | 确认                                 |
| M-10 | 中   | 桌面端未签名/未公证、Release 无 SHA-256 清单；无自动更新                                                          | 确认                                 |
| M-11 | 中   | `.env.example` 的 DB/MinIO/S3 占位符可当真值使用（只有 JWT 在 production 被拒）                                   | 确认                                 |
| M-12 | 中   | 独立导入器允许任意 `http://` 远程地址并明文送口令/PAT；扩展把 PAT 明文存 `chrome.storage.local`                   | 确认                                 |
| L-1  | 低   | gateway 覆盖 `X-Forwarded-For` 为代理地址，真实客户端 IP 丢失                                                     | 确认                                 |
| L-2  | 低   | 备份只保留一个 generation，误删/勒索会覆盖上一份                                                                  | 确认                                 |
| L-3  | 低   | `assert-safe-target` 只校验字面 host/库名，且只挂在 `db:migrate:deploy`                                           | 确认                                 |
| L-4  | 低   | `@scarf/scarf` 安装期上报（仅 CI 关闭）                                                                           | 确认                                 |
| L-5  | 低   | 桌面只拦 `will-navigate`，未拦 `will-redirect`；媒体协议把 `Origin: null` 当合法调用方                            | 确认                                 |
| L-6  | 低   | Android 编辑器 WebView `allowContentAccess=true` + JS 桥                                                          | 确认（利用链需要页面被投毒）         |
| L-7  | 低   | 分享渲染单一全局串行通道，无 owner 公平轮转                                                                       | 确认（可用性）                       |
| L-8  | 低   | coordinator 把“调用方断开/写超时”也当成节点故障隔离；节点在途未归零前无法解除                                     | 很可能                               |

依赖面：本轮 `npm audit --omit=dev` 为 0 项；全量 7 项中危，全部在 Electron 打包链（`minimatch` ReDoS，经 `electron-builder`/`@electron/universal` 传递），无高危/严重。

## 三、重点发现

### H-1 明文备份 = 一次泄露交出全部密钥与照片

位置：`scripts/backup/backup.py:342`、`:369-371`、`:444-450`；`scripts/backup/plain_nas.py`；`docs/backup-and-restore.md`。

```python
shutil.copyfile(ROOT / ".env", INPUT / "deployment.env")      # 整个 .env 原样进备份
("database.dump", 'pg_dump -U "$POSTGRES_USER" -d sekereagle -Fc'),
("globals.sql",   'pg_dumpall -U "$POSTGRES_USER" --globals-only'),  # 含角色口令哈希
for name in ("database.dump","globals.sql","deployment.env", ...):
```

备份里同时有：全部照片/视频对象、完整数据库（用户、PAT 哈希、全部元数据）、口令哈希、`JWT_ACCESS_SECRET`、`POSTGRES_PASSWORD`、`MINIO_ROOT_PASSWORD`、`S3_ACCESS_KEY_ID/SECRET`、`MLX_EMBEDDING_TOKEN`。旧的 restic 加密仓库已退役，密钥文件也已删除，所以现在没有“密钥另行保管”这层保护。

前提：能读到 NAS 备份目录即可——NAS 账号被盗、共享 ACL 过宽、Hyper Backup 把目录复制到别处、快照外泄。后果不是“泄露一部分照片”，而是可离线伪造会话、离线跑口令、长期潜伏，并且备份副本本身就在另一台机器上。

建议：用 age/restic 对每个 generation 加密，密钥放 Keychain/独立介质；从备份剔除 `deployment.env` 与 `globals.sql`（或单独加密）；导出用最小权限只读账号；恢复演练固定用占位密钥。这项在 [security-hardening-todo](../../security-hardening-todo.md) 的 SEC-04 仍未勾选。

### H-2 公网登录是单因素口令，且没有审计

位置：`apps/api/src/auth/auth.controller.ts:52-58`、`apps/api/src/auth/password.service.ts:13-61`；网关无 `limit_req`；`auth/` 下无任何 logger。

现有控制（比“完全没有”好）：

- bcrypt cost 12；未知邮箱也跑一次 dummy compare，避免用户枚举时间差。
- 按归一化邮箱的内存退避：连续 5 次失败后 1 秒起、指数增长、封顶 60 秒（`password.service.ts:16-36`）。
- 口令策略 12–128 字符、UTF-8 ≤72 字节；登录/刷新/`auth/me` 响应 `no-store`。
- refresh token 轮换 + 重用检测（重用时撤销整个 family）；改密/停用递增 `authVersion` 并撤销全部 refresh/PAT。

仍缺的：

- **没有 MFA**（管理员尤其）。管理员能重置任意已知 `userId` 的口令、停用账号；口令一旦被撞开，账号即接管。
- **退避可绕过**：按邮箱计数、进程内存保存。换邮箱撞库不受影响；API 重启清零；多实例不共享。
- **没有 IP/全局并发控制**：每个未知邮箱请求都会执行一次 cost 12 的 bcrypt（约 200–300 ms CPU）。Node 默认 4 个 libuv 线程，匿名请求可以把登录队列打满，造成登录不可用并挤占其他异步工作。这不是“产品配额”，是登录接口的真实资源保护。
- **没有认证审计**：登录成功/失败、refresh 重放、PAT 创建/使用/撤销、管理员改密/停用/建号，应用层都不记录；群晖/网关访问日志也没有登录结果。
- 失败响应会区分“账号已停用”（口令正确后 403）与“邮箱或密码错误”，属于低敏枚举面。

建议：管理员 TOTP + 恢复码；登录接口加全局并发信号量/IP 级失败退避（只保护资源，不做产品配额）；补结构化认证事件（不含密码/token/cookie/完整邮箱）；把 `Secure`/`HttpOnly`/`SameSite` 与 401/403 行为纳入 HTTP 回归。

### H-3 计算/媒体节点：明文 HTTP + 长期静态 bearer

位置：`apps/compute-coordinator/server.mjs:155,170`、`apps/worker/src/remote-media.ts:117-121,145`、`scripts/mlx-process-env.py:39`、`docs/compute-fleet.md`。

```js
const headers = { authorization: `Bearer ${slot.node.token}`, 'content-type': contentType };
const upstream = await fetcher(slot.node.url + path, { method: 'POST', headers, body, ... });
```

```ts
const server = createServer((req, res) => { ... });   // node:http，无 TLS
if (!authorized(req.headers.authorization, token)) return send(401, ...);
```

`fleet.mjs` 允许 `http:` 与 `https:` 的私网节点 URL，实际部署用的是 `http://<私网 IPv4>:<端口>`；节点 token 是运维离线生成的长期静态值，无过期、无 nonce、无客户端证书。协调器在 NAS，媒体/嵌入节点在 Mac/Windows，链路必然横穿局域网。文档也明确把这条链路定义为“受信局域网”，并承认“对同一账号内已可读取私有文件的恶意程序，不将 bearer 接口当作额外隔离边界”。

被利用后的影响：

- 被动嗅探即可拿到所有 owner 的照片/视频字节（隐私面最大）和节点 token；token 可无限重放。
- MITM/被攻陷节点可以返回任意同尺寸 WebP/切片/视频；`remote-media` 只校验“输入哈希回显一致 + 格式/尺寸”，节点自己算哈希就能自洽。人脸与嵌入结果连这种自洽校验都没有（`faces()` 不使用输入哈希）。
- 可把 A 的预览写成 B 的缩略图（尺寸匹配即可）、污染语义向量、把陌生人并入某人或抹掉人脸。

建议：节点链路改 TLS（自签 CA + 证书固定/双向认证），至少给节点 token 加轮换与最小作用域；远端结果用节点私钥签名或附加可验证的输入绑定；人脸/嵌入结果强制带 `inputSha256` 并与客户端实际发送字节比对；MLX 只监听 Docker 可达地址或 loopback。

### M-1 CSP Report-Only + 无 HSTS

位置：`deploy/gateway/nginx.conf:41`、`apps/web/nginx.conf:19`；生产响应头实测。

当前没有找到 HTML 注入 sink（`dangerouslySetInnerHTML`/`innerHTML`/`eval`/`new Function`/`document.write` 在 `apps/web/src`、`apps/desktop/src`、编辑器页、两个插件里均为 0 处；React 默认转义；唯一的 `innerHTML` 是静态字符串）。所以这不是“现在就能打的 XSS”，而是“一旦将来出现注入，浏览器不会拦”。

CSP 里的 `frame-ancestors 'none'` 也只是 Report-Only；点击劫持目前靠 `X-Frame-Options: DENY`（强制）挡住。HSTS 缺失意味着首次访问仍可能被降级；仓库网关明确不设 HSTS（理由是同主机还有其他 HTTP 服务，HSTS 是 host 级），所以应在群晖反代/域名层设置，而不是在容器里。

建议：在 TLS 终止点加 HSTS（确认所有子域都支持 HTTPS 后）；CSP 先双头观察，再改成强制；保留 `report-uri` 收集违规。

### M-2 容器与镜像供应链

位置：`deploy/mac/docker-compose.yml`（postgres/minio/api/worker/web/gateway 均无 `user`/`read_only`/`cap_drop`/`security_opt`，也没有自定义 `networks`）；`apps/api/Dockerfile:1,51`；`apps/web/Dockerfile:1,22`。

- API/worker 运行时是 `USER node`（好），但 web/gateway 的 nginx master 仍是 root，所有容器保留默认 capabilities，rootfs 可写。
- 只有 compute-coordinator 做了 `read_only + cap_drop + no-new-privileges`。
- 所有服务同一默认 bridge，没有数据层 `internal: true` 分段。
- 镜像只用可变 tag（`node:22-bookworm-slim`、`nginx:1.31-alpine`、`pgvector/...`、`minio/...`），无 `@sha256`。
- runtime 阶段用 `npm install --no-save prisma@7.10.1` 而非 `npm ci`，绕过 lockfile integrity。

这不是“已经被打”，而是“任一容器 RCE 后横向成本很低”。建议：`cap_drop: [ALL]` + `no-new-privileges` + 只读 rootfs/tmpfs；数据层单独 internal 网络；镜像固定 digest；Prisma CLI 走 lockfile 安装。

### M-3 reader 共享 bearer 可读任意 owner

位置：`apps/api/src/eagle/reader-server.ts:19-24,112-116,137`、`deploy/mac/docker-compose.library-reader.yml`。

```ts
scope: z.object({ ownerId: z.string().min(1), libraryMode: z.enum(['MATERIAL','PHOTO']) }).strict(),
...
if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) { send(401, ...); return; }
...
const index = await store.read(query.scope, cancellation.signal);
```

reader 不推导主体，`scope.ownerId` 完全来自请求体；认证只有一个共享 bearer。端口没有发布到宿主（好），但容器内监听 `0.0.0.0`，同一 compose 网络可达。任何拿到 `EAGLE_READER_TOKEN` 的路径（API 进程 RCE、能读环境变量/`docker inspect` 的运维面、同网络被攻陷容器）都能读任意 owner、任意模式的资产 ID、统计、facets、颜色页、语义结果。没有找到用户可控 URL 的 SSRF 入口，所以这条需要“先拿到 token”。

建议：按调用方发短时 token 或 mTLS 服务身份，reader 侧校验 `scope.ownerId` 与调用方一致；端口固定 loopback 或同容器网络。

### M-4 浏览器扩展抓任意 URL

位置：`plugins/browser-capture/src/queue-runner.js:286`、`capture-source.js:20`、`manifest.json`（`host_permissions: ["<all_urls>"]`）。

```js
response = await fetchImpl(sourceUrl, {
  credentials: 'include',
  cache: 'no-store',
  referrer: pageUrl,
  referrerPolicy: 'strict-origin-when-cross-origin',
});
```

被下载的 `sourceUrl` 只校验协议（http/https/data），不校验是否与页面同源。恶意页面放一个 `<img src="http://192.168.1.1/cgi/reboot">`，诱导用户 Alt+右键，扩展会用自己的 host 权限和用户在该主机的 Cookie 去 GET，把响应当素材传进图库。影响是内网 GET 型 CSRF + 内网数据被“搬”进用户自己的图库（攻击者拿不到响应内容），不是外泄。

建议：`credentials:'omit'`，或只对与 `pageUrl` 同源的 URL 保留 include；非同源候选要求显式确认/域名白名单。

### M-5 先查后判、只按 id 落库 + 门禁放行

位置：`apps/api/src/eagle/library-manual-tag.service.ts:522-527`、`:627-641`；`library-query-boundary.test.ts:7-14`。

```ts
const tag = await transaction.eagleManualTag.findFirst({
  where: { ownerId, id: tagId, libraryMode: this.libraryMode },   // 唯一 owner 校验
});
...
await transaction.eagleManualTag.delete({
  where: { id: tagId, libraryMode: this.libraryMode },            // 无 ownerId
});
```

`findFirst` 与 `delete` 在同一事务、`id` 是全局唯一 UUID，所以当前不可直接利用；但写路径自身不再校验归属。标签组更弱：归属校验在事务外，删除在另一个事务里。门禁 `hasLibraryScope` 只要求 `ownerId` **或** `libraryMode`，恰好放行这种写法，且只扫 `eagle/*.service.ts`，`photos/` 等目录不在范围内。类似“先查后判、只按 id update”的位置还有 `photo-management.service.ts`、`photo-person-merge.ts`、`photo-agent.service.ts`、`import-item.repository.ts` 等多处；`eagleExternalAsset.update` 甚至只有 `libraryMode`。

建议：写入一律 `updateMany/deleteMany({ where: { ownerId, libraryMode, id } })` 并校验 `count===1`；门禁改成“where 必须含 ownerId”，覆盖 `photos/`，并保留“只写 libraryMode 必须失败”的反例。

### M-6 上传预签名不绑定分片字节

位置：`apps/api/src/storage/object-storage.service.ts:83`、`apps/api/src/eagle/eagle-upload.service.ts:988-996,528-540`。

`presignUploadPart` 只签 `Bucket/Key/UploadId/PartNumber`；`partCount` 只限制编号上限；实际对象大小在 `complete` 之后才 HEAD 校验。已认证用户可以声明 1 字节、实际往一个分片写 32 MB（网关 `client_max_body_size 32m`），或对 5 GB 会话每片多发，最终在 complete 时失败、24 小时后被 MinIO 清理。这是资源面而非越权面，且被“声明大小 × 分片数”约束，但值得把 `ContentLength` 签进预签名并在 complete 前用 `ListParts` 校验每片大小。

### M-7 原始错误回传

位置：`apps/api/src/eagle/eagle-upload.service.ts:270,557-574,890-905`、`apps/api/src/eagle/import/adapters/prisma/import-item.repository.ts:537-543`。

`lastError`/`errorMessage` 直接把 `error.message.slice(0,2000)` 存库并回传，前端在 `<pre>` 里展示。React 会转义，所以不是 XSS；但 S3/DB 异常可能带内部 endpoint、host、约束名。建议持久化稳定错误码，原始消息只进服务端日志。

### M-8 隐私可见性在发起上传时冻结

位置：`apps/api/src/eagle/eagle-upload.service.ts:148-159,742-762`；`photo-request-body` 不涉及。

`includePrivate` 在 `initiate` 时写进会话，完成/去重/替换阶段不再看当前 principal。同一 owner 在解锁窗口内发起上传、窗口过期后完成，发布去重仍会按私有资产查，可能知道私有资产的 ID；`replacementAssetId` 指向私有资产时也未复查当前可见性。不跨用户，影响限于 owner 自己的私密资产。建议会话保存 `privacyVisibleUntil` 或 grant 标识，发布事务按当前时间重新判断。

### M-9/M-10/M-11/M-12（合并说明）

- **MLX `0.0.0.0:11435`**：`scripts/mlx-process-env.py:39`，token 校验 fail-closed（好），但 bearer 走明文 HTTP，token 也在 `.env` 里并会进备份。建议只监听 Docker 可达地址或加防火墙/mTLS。
- **桌面未签名**：`apps/desktop/package.json` 的 mac 只有 `hardenedRuntime`，无 `identity`/`notarize`；Windows release 显式 `CSC_IDENTITY_AUTO_DISCOVERY=false`，Release 无 SHA-256/attestation。没有自动更新，所以不存在更新源劫持面，但手动替换 exe/app 时系统不校验发布者。
- **`.env.example` 占位符**：只有 `JWT_ACCESS_SECRET` 在 production 被拒绝；`POSTGRES_PASSWORD`、`MINIO_ROOT_PASSWORD`、`S3_ACCESS_KEY_ID/SECRET` 可直接用示例值启动。建议把占位符/低熵检查扩展到全部密钥，compose 用 `${VAR:?}` 强制赋值。
- **独立导入器**：`plugins/eagle-importer/js/utils.js` 接受任意 `http://` 远程地址并明文送邮箱口令/PAT；浏览器扩展把 PAT 明文存 `chrome.storage.local`（`options.js:56`）。前者建议远程强制 HTTPS（http 仅 loopback/私网且显式确认），后者建议至少放在 `storage.session` 或依赖系统钥匙串。

## 四、已确认做得好的部分

这些不是客套，是这轮逐条追过的结论：

- **owner 隔离**：所有 `assetId/renditionId/pyramidId/tagId/folderId/personId/groupId/operationId` 入口都先经 owner 限定的读取；跨 owner 与不存在都返回同一个 404；DTO 不接受 `ownerId`；复合外键 `[ownerId, libraryMode, ...]` 挡住跨 owner 关联；操作子项用复合外键；游标内嵌 owner+mode+隐私。
- **私密**：读取/列表/搜索/媒体/人物/地图/统计/查重都经 `privateVisibilityWhere`/`visibleAssetWhere`；PAT 固定 `canViewPrivate=false`；未声明模式的路由强制清零；私密资产的磁盘缓存标记被拒绝。
- **媒体**：DB MIME 不是 S3 元数据；inline 白名单只含 JPEG/PNG/GIF/WebP/AVIF/MP4；其余 `attachment`；`nosniff`；Range 解析拒绝多段/倒置；对象键 `users/<owner>/` + 禁 `..`/`//`/`\`/NUL + 长度上限；rendition/tile 还校验 `revision === mediaRevision`。
- **认证**：JWT 固定 HS256；refresh 轮换 + 重用检测 + 账号行锁；改密/停用递增 `authVersion` 并撤销全部 refresh/PAT；bcrypt 12；登录 dummy hash 防时间枚举；Cookie `HttpOnly; SameSite=Strict`（`Secure` 取决于 `CANONICAL_ORIGIN`，见下）。
- **上传/导入**：对象键服务端随机生成、文件名清洗；MIME 以 Sharp/HEIF/LibRaw/ffprobe 实际内容为准；无 zip 解压代码、无服务端 URL 抓取；`execFile` 无 shell；媒体子进程环境白名单；临时目录 `mkdtemp(0700)` + 清理。
- **Electron**：`contextIsolation/sandbox/nodeIntegration=false/webSecurity=true/webviewTag=false`；权限全 deny；`setWindowOpenHandler` 全 deny；导航限 origin；preload 暴露的 IPC 双向校验（路径白名单、UUID、系统对话框）；媒体协议授权基于服务端真实快照；缓存 0700、临时文件 0600。
- **Android**：token 用 AndroidKeyStore AES-GCM，不是明文；`allowBackup=false`；`cleartextTrafficPermitted=false`（debug 仅 localhost）；只有 launcher activity exported；主 WebView 无 JS 桥、无文件访问。
- **MCP**：stdio only；base 强制 loopback；PAT 文件 `O_NOFOLLOW` + 0600 + uid + 大小 + 格式，无 TOCTOU；工具默认只读，不能审核/删除/发送。
- **CI/供应链**：无 `pull_request_target`；第三方 action 全部 commit SHA 固定；默认 `contents: read`；gitleaks + dependency-review + CodeQL；lockfile 全 integrity；生产依赖 audit 0。
- **备份接收端**：路径穿越/符号链接/重复条目/SHA-256 清单/所有权标记/`umask 077`/目录 0700 文件 0600 都做了；恢复用 `--network none` 的隔离 `sekereagle_test`。

## 五、需要你确认的线上事实

这些我无法从仓库或本机确认，且会直接改变风险等级：

1. **线上 `Set-Cookie` 是否带 `Secure`**。`BrowserSessionService` 用 `CANONICAL_ORIGIN.startsWith('https://')` 决定；`deploy-nas.mjs` 渲染的是 `http://localhost:8181`。如果线上沿用该渲染，refresh/access cookie 都不带 `Secure`。请在浏览器 DevTools 或 `curl` 登录响应里确认。
2. **群晖反代是否已加 HSTS**。仓库网关明确不加（host 级原因），所以只能在 DSM/域名层加。
3. **NAS 备份目录的实际 ACL、Hyper Backup 范围、快照可见性**。如果只有管理员可读，H-1 的即时风险会低一些；但“备份副本在别处”这一点不变。
4. **`8180` 端口是什么**。从本机 TCP 可连但不是 HTTP；如果它是旧 Mac 实例或旧入口，应关闭。
5. **计算节点 URL 是否全部 `http://`**。如果其中已有 `https://` + TLS 终止，H-3 的范围会小很多；按代码默认和文档描述，大概率仍是明文。
6. **管理员是否有 TOTP/恢复码**。代码里没有 MFA，如果靠外部（如群晖 Access Control）挡在前面，请确认它覆盖 `/api/auth/login`。
7. **PAT 的实际有效期与使用范围**。模型允许 `expiresAt: null`；如果线上 PAT 都是永久且带 `asset:write`，泄露后果更大。

## 六、如果怀疑被入侵，先看哪里

应用层没有认证审计，所以现阶段只能靠下面这些痕迹：

- 群晖/反代访问日志：`/api/auth/login` 的 4xx/5xx 突增、单一 IP 多邮箱、异常 User-Agent。
- `RefreshToken.lastUsedAt` 与 `PersonalAccessToken.lastUsedAt`：非本人时间/地点的使用；被撤销的 family。
- `UploadSession`/`ImportRun`/`LibraryShareRender` 的异常创建量；`EagleAssetOperation` 的异常批量删除/发送。
- `AppDeploymentIdentity` 是否被改；`User.authVersion` 是否异常递增；`User` 是否多出未知账号。
- NAS 备份目录的访问审计/快照；MinIO 是否有多余的 bucket policy/user。
- 网关/容器日志里的 5xx、`ORIGIN_REJECTED`、`UNAUTHORIZED` 突增。

一旦确认泄露，按“备份里有什么就换什么”的顺序：`JWT_ACCESS_SECRET`（会踢掉全部会话）、`POSTGRES_PASSWORD`、`MINIO_ROOT_PASSWORD` + `S3_ACCESS_KEY_ID/SECRET`、`MLX_EMBEDDING_TOKEN`、`EAGLE_READER_TOKEN`、`EAGLE_COMPUTE_EXECUTION_TOKEN`/`ADMIN_TOKEN`、全部 PAT 与 refresh session、bootstrap 环境文件。注意：换 JWT 密钥会让所有隐私授权 cookie 失效，用户需要重新登录并重新解锁私密。

## 七、按风险排序的处理建议

不写工期，只写顺序和理由：

1. **备份加密 + 从备份移除 `.env`/`globals.sql`**。这是唯一“泄露一次就全盘皆输”的项，且不依赖攻击者先拿到任何东西。
2. **管理员 MFA + 登录资源保护 + 认证审计**。公网唯一无需前提的入口；先补 TOTP，再补全局并发/IP 退避，最后补结构化事件。
3. **计算/媒体节点链路 TLS 或受信隧道 + 结果绑定**。照片字节明文过 LAN 与“节点可伪造结果”是隐私面的硬伤；如果暂时不改，至少把节点网段、防火墙和“受信 LAN”前提写进运行文档并定期核对。
4. **HSTS + 强制 CSP + 容器最小权限/网络分段**。纵深防御，成本低，能显著抬高“单点 RCE → 整栈”的门槛。
5. **把“先查后判、只按 id 写”收紧成 owner 限定写 + 门禁覆盖 `photos/`**。当前不可直接利用，但这是最容易随重构重新变薄的一条。
6. **reader 按调用方身份、扩展去掉 `credentials:'include'`、上传分片绑定字节、错误码化 `lastError`**。都是局部改动，能关掉一类“拿到一个 token/一次误操作就放大”的路径。
7. **桌面签名/公证 + Release SHA-256；`.env.example` 全密钥占位符拒绝；备份保留多代**。发布与运维卫生。

## 附：本轮使用的核对命令

```sh
# 生产安全头（无凭据）
curl -sS -I --noproxy '*' https://yuntai.design:8181/

# Origin 校验（400=通过校验进入 DTO；403=拒绝）
curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://yuntai.design:8181/api/auth/login \
  -H 'content-type: application/json' -H 'origin: https://yuntai.design:8181' \
  -d '{"email":"probe@example.invalid","password":"short"}'

# 依赖
npm audit --omit=dev
npm audit

# 容器监听/权限（在 NAS 上）
docker inspect --format '{{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}}' <container>
```

本文只记录审查结果，未修改代码、配置、备份、账号或运行状态；后续修复以单独提交与验收为准。

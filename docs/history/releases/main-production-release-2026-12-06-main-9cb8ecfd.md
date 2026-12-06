# 2026年12月6日 编辑器关闭确认移除（9cb8ecfd）

> 状态：历史记录 | 归档日期：2026-12-06 | 不代表当前运行状态；现行事实读 [current-runtime](../../current-runtime.md)。

## 范围与版本

- 运行源码：`9cb8ecfdb7c5398eec7bc68a14de71dc28446d3f`（仅 web 变更；API／operations／library-reader／share-renderer／nas-media 未变）。
- Web：`sekereagle/web:main-9cb8ecfd`（linux/amd64），镜像 ID `sha256:76746f6068a2837604d864486e84fa92122601b99d055baa7a28f281262d8206`。
- 其余镜像保持 `sekereagle/api:main-5a67e72f`、`sekereagle/worker:main-176b06e5-cuda`、`pgvector/pgvector:0.8.6-pg16`、`nginx:1.31-alpine`。
- 变更内容：照片编辑器有草稿保存时，关闭不再弹“关闭编辑器？”确认框；关闭前补写未落盘的草稿，写入失败留在编辑器并提示重试。无草稿保存的开发测试页保留“放弃未保存的修改？”确认。数据库无迁移，原图与既有草稿不受影响。

## 构建与验收

- Web 镜像以现用 `sekereagle/web:main-22b9e92b` 为基座，叠加本提交静态产物，在 2080nas 上构建；label revision 为 `9cb8ecfd…`。
- 镜像内 `index.html` SHA-256 为 `720393a113fcbca29314edac74c741db3207eed8b1a3edc58300b47b260b9429`，`assets/PhotoEditor-DxivVqdX.js` SHA-256 为 `eb601e61ee6e804c2f7f127c20c7558a6b386aa2c58a0aea73ffdc15bd9eb59b`，与本机构建逐字节一致。
- 本机固定测试图库真实浏览器验收：打开无草稿 PNG 编辑器，曝光改为 +0.35 后立即关闭——无确认框回到查看器；重新打开恢复 +0.35；再按 Esc 关闭同样无确认框。验收产生的草稿已按 assetId 删除，原有草稿未改。
- 前端全量测试 1276 项通过；PhotoEditor 新增 3 项关闭流程回归；typecheck、lint、build 通过。

## 切换与验证

- 切换前记录 `compose.routeA.yml` SHA-256 `71705a2c47c83cc4e75a50648fc927b3246bba25f3e98f79e865ce8329e3de13` 与全部容器镜像；备份为 `maintenance/main-9cb8ecfd/compose.routeA.yml.before`。
- 仅修改 compose 中 web 镜像 tag，执行 `docker compose -f compose.routeA.yml up -d --no-deps web`；其他容器镜像与 ID 未变。
- web 容器 healthy、0 重启；公网首页 200、`/api/health/ready` 200。
- 公网 `index.html` 与 `assets/PhotoEditor-DxivVqdX.js` 的 SHA-256 与镜像内、本机验收构建一致。

## 回退

- Web 回退镜像：`sekereagle/web:main-22b9e92b`（镜像 ID `sha256:c976871e970cb1c7f74024ef9ccb4a234da12c3cacb82635836c7afc6ef60742`，线上首页 SHA-256 `112145e1f25fe1dab64668d7e2d07abcf0bb3a7af941bfae69b73ab3d316cec9`）。
- 回退命令：`cp maintenance/main-9cb8ecfd/compose.routeA.yml.before compose.routeA.yml && docker compose -f compose.routeA.yml up -d --no-deps web`。
- 本次无数据库迁移与不可回退数据。

## 证据

- NAS 私有 `maintenance/main-9cb8ecfd/`：`before.txt`、`after.txt`、`rollback.json`、`compose.routeA.yml.before`、`build/`（Dockerfile 与静态产物）。
- 本机私有 `.local/ui-verification-2026-12-06/`：`verify-close.mjs`、`verify-result.json` 与 5 张截图。

## 未验证

- 生产账号登录后的真实交互（无生产账号凭据）；线上与固定测试图库验收构建哈希一致。
- 桌面客户端渲染进程与安卓原生编辑器未单独启动复测；二者加载同一 web 构建／同一编辑器组件。

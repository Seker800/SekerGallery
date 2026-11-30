# 语义搜索迁到 2080 CUDA（2026-11-30）

> 状态：历史记录 | 日期：2026-11-30 | 对应提交：本次提交（基于 worker `176b06e5`）

## 决定

Mac 退出图库，语义搜索改由 2080 NAS 的 RTX 2080 Ti 生成向量。现有 120,911 条有效图片向量保留复用，**不做全库重算**。

## 实施

- `services/cuda-embedding` 的 CUDA 后端以 fp16 运行；模型 `Qwen/Qwen3-VL-Embedding-2B`、修订 `9f2f7e710d6d81056aa5c0a4f04764fec6bb7bda`、1024 维；权重 SHA-256 `c73fa9caeddeb3ff831d46c085a7a5708343248ca777e90f2d486964464509c1`。
- 宿主机 venv `/home/seker/cuda-embedding/venv`（`torch 2.13.0+cu130`、CUDA 13），模型 `/home/seker/cuda-embedding/model`，token `/home/seker/cuda-embedding/token`（600），监听 `192.168.31.175:11438`，容量 3、批大小 4。
- 必须设置 `TORCH_DISABLE_NATIVE_JIT=1`。PyTorch 2.13 的 Triton 内核会现场编译需要 `Python.h` 的 C 模块，系统未装 python3-dev；该开关让 `bmm` 回退到普通 CUDA 路径。
- API 与 nas-media 的 `MLX_EMBEDDING_URL` 都指向新服务；worker 原先为空的 `MLX_EMBEDDING_TOKEN` 从项目 `.env` 补上；nas-media 任务清单加回 `GENERATE_EMBEDDING`。
- worker 镜像 `sekereagle/worker:main-176b06e5-cuda` 由现用镜像加一份编译后的 `embedding-client.js` 派生；源码改为接受直连 `accelerator: 'cuda'`，并补了回归测试（9/9 通过）。
- 服务由用户 crontab 的 `@reboot` 行启动，并有 5 分钟 watchdog。

## 资格证据

- 100 张随机真实照片与库内 Mac 旧向量对比：最差余弦 `0.998305`，平均 `0.99916`，0 失败，单张 `0.426s`。
- 20 个中文搜索词对 120,911 条有效图片向量做前 20 名排序：Mac 旧查询与 CUDA 新查询最少重合 `19/20`，平均 `19.65/20`，第一名 `19/20` 一致。
- 当年 3090 的对照为最差余弦 `0.98248` 且排名门禁不通过；本次结果明显更好，因此复用旧向量。
- 121 条待处理 `GENERATE_EMBEDDING` 全部完成，新增 121 条当前空间 READY 向量，本次新增失败 0；2 条 2026-11-16 的 `DEPENDENCY_FAILED` 历史失败保留。

## Mac 退出

- Mac MLX 服务已停机，launch agent 已 `launchctl disable`；旧向量未改写。
- Mac 上的 Ollama 与安卓测试图库未在本任务范围内改动。

## 回退

停 CUDA 服务；把 API/nas-media 的 `MLX_EMBEDDING_URL` 改回 `http://192.168.31.139:11435`；worker token 改为 Mac `.env` 的 token；在 Mac 上 `launchctl enable` 后 `bootstrap` MLX。旧向量无需重算。

## 验证边界

- 浏览器实际搜索：用户确认正常（2026-11-30 21:44）。
- 未验证：真实重启后的 crontab 自启与 watchdog。

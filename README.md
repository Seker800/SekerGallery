<h1 align="center">
  <img src="apps/web/src/assets/seker-gallery-logo.svg" width="36" align="absmiddle" alt="" />
  SekerGallery
</h1>

<p align="center">
  <strong>多用户自托管图库，支持本地 AI 搜图、照片编辑和桌面截录屏。</strong>
</p>

<p align="center">
  简体中文 · <a href="README.en.md">English</a><br />
  <a href="#开始使用">开始使用</a> · <a href="#客户端与版本">客户端与版本</a> · <a href="apps/eagle-migrator/README.md">从 Eagle 迁移</a>
</p>

![SekerGallery 网页端，左侧可切换四个图库，当前在素材库浏览旅行参考图和智能文件夹](docs/screenshots/workspace-zh.jpg)

收集参考图时，可以连同网页来源一起保存。几个月后忘了文件名，搜「海边的建筑」就能按画面找图。旅行回来，按地点挑片、批量调色，把成片发到作品库，原片留在照片时间线。

**初次使用，推荐[部署网页版](#开始使用)。** 本页介绍 `main` 分支。GitHub 上的[桌面安装包](https://github.com/Seker800/SekerGallery/releases)早于四图库和桌面截录屏功能。

## 四个图库，各自整理

- **素材**　拖入参考文件、粘贴图片，或用 [Chrome 扩展](plugins/browser-capture/README.md) 采集网页图片和视频，保留来源网址。
- **照片**　按时间、地图和人物浏览相机原片、手机照片和实况照片，按相机、镜头和 EXIF 筛选。
- **作品**　单独给修好的照片、设计稿和交付文件打标签、评星，用智能文件夹归集系列作品。
- **临时**　暂存截图、录屏和待整理文件。断网时也能在桌面端预览本机截录屏，恢复连接后由队列上传。

四个图库分别搜索、管理标签和回收站。**「发送到」会移动文件。** 目标图库接收成功后，源项直接移除，不进回收站。要同时保留原片和作品，先在编辑器里另存成片，再发送成片。

## 记得画面，就能找回图片

下图是早期演示图库中搜索 **「海边的建筑」** 的实际结果。排在第一位的图片名为 `IMG_0001`，没有人工标签。

![搜索“海边的建筑”得到的真实结果，摄于 2026 年 11 月的演示图库](docs/screenshots/showcase-search.jpg)

- **保存这次搜索**。把画面描述和评分、日期等条件存进[智能文件夹](docs/semantic-smart-folders.md)。以后导入的新图完成索引后，符合条件的会自动出现，原文件位置不变。
- **沿用自己的分类**。系统根据已标注的图片推荐现有标签，你可以批量确认、修改或拒绝。
- **清理重复项**。用[查重清理](docs/library-duplicates.md)找出完全相同的文件，或比较缩放、压缩、转格式后的相似画面。确认后再移入回收站。

内容检索使用本地 **Qwen3-VL-Embedding-2B**，支持 [Apple Silicon 上的 MLX](services/mlx-embedding/README.md) 和 [NVIDIA CUDA](services/cuda-embedding)。向量服务不可用时，仍可按文件名和人工标签搜索。

## 从选片到成片

在[地图](docs/photo-map.md)上选一个拍摄地点，展开连拍和相似照片组，对比清晰度、选出代表照片。还可以播放[实况照片](docs/live-photos.md)、校正人物分组，或查看[拍摄统计](docs/photo-statistics.md)。

[照片编辑器](docs/photo-editor.md)支持裁剪拉直、曲线、HSL、色彩分级、LUT 和摄影水印。调整时可缩放、拖动画面检查细节，草稿自动保存。同一组照片可以批量套用调色和水印，每张照片使用自己的拍摄参数。

![网页编辑器的 HSL 调整与摄影水印预览，Fronalpstock 摄影作品由 Hannes Röst 拍摄](docs/screenshots/editor-zh.jpg)

编辑保留原文件。RAW 和 HEIC／HEIF 可用预览图调整，保存时由服务端从原件生成全分辨率成片。照片库会把成片与原片归在同一组。需要发图时，可下载原件或复制[长边最高 4096 像素的分享版](docs/image-copy.md)。

## 开始使用

**先部署服务端，再连接客户端。** 文件导入后由图库托管。管理员创建账号，用户之间的数据相互隔离，不开放公开注册。

1. 按[本机部署手册](docs/operations-runbook.md)准备 macOS、Docker Desktop 和服务配置。开发环境使用 Node.js 22.12 以上的 22.x 版本与 npm 10。
2. 启动服务并创建首个管理员，在浏览器打开 `http://localhost:8180`。先导入几张照片，或按[迁移指南](apps/eagle-migrator/README.md)预检已有 Eagle 图库。
3. 升级前备份数据库与原文件。仅备份客户端缓存无法恢复图库。

**只想试试调色？** 在仓库根目录运行以下命令，打开[本地编辑器](http://127.0.0.1:4173/dev/photo-editor)，选择「使用高清实拍照片」。这个入口无需图库服务，保存结果只留在当前浏览器。

```sh
npm ci
npm run dev --workspace @sekereagle/web
```

## 客户端与版本

> 状态：持续开发 · 核验日期：2026-12-17 · 对应提交：[bf25c6e4](https://github.com/Seker800/SekerGallery/commit/bf25c6e4cb3472bedabbd925a3a5c7c080db9cef)

| 平台                            | 获取方式与功能范围                                                                                                                                                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 网页                            | 随服务端部署。四图库、搜索、整理和编辑的主要入口，支持简体中文和英文。                                                                                                                        |
| [macOS / Windows](apps/desktop) | 主线源码 **0.1.10**，支持本机缓存、原件拖出和截录屏队列。[公开下载 v0.1.5](https://github.com/Seker800/SekerGallery/releases/tag/v0.1.5) 沿用 SekerEagle 文件名，缺少新版截录屏和编辑器支持。 |
| [Android](apps/android)         | 源码 **0.9.41**，支持浏览、手机相册备份、下载原图与系统分享。GitHub Releases 暂无 APK。                                                                                                       |

要使用主线桌面功能，先部署同版本的服务端。在仓库根目录安装依赖后，运行 `npm run start --workspace @sekereagle/desktop` 启动客户端。

[支持格式](docs/camera-media.md) · [截图与摄影署名](docs/screenshots/README.md) · [隐私说明](PRIVACY.md) · [安全策略](SECURITY.md) · [贡献指南](CONTRIBUTING.md)

主体代码采用 [Apache-2.0](LICENSE)，MLX 向量服务采用 [GPL-3.0-only](services/mlx-embedding/LICENSE)。[第三方组件与模型](THIRD_PARTY_NOTICES.md)及截图中的摄影作品各自遵循原许可。编辑器样片 © Hannes Röst，[CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)。

SekerGallery 是独立社区项目，不是 Eagle 官方产品。

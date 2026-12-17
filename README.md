<h1 align="center">
  <img src="apps/web/src/assets/seker-gallery-logo.svg" width="36" align="absmiddle" alt="" />
  SekerGallery
</h1>

<p align="center">
  <strong>自托管的素材与照片管理工具</strong><br />
  本地 AI 搜图 · 网页采集 · 截图录屏 · 照片编辑 · 手机原片备份
</p>

<p align="center">
  简体中文 · <a href="README.en.md">English</a><br />
  <a href="#安装">安装</a> · <a href="#android-app">Android App</a> · <a href="#桌面截图与录屏">桌面端</a> · <a href="apps/eagle-migrator/README.md">从 Eagle 迁移</a>
</p>

![素材库与智能文件夹](docs/screenshots/workspace-zh.jpg)

**素材**存参考图，**照片**按拍摄时间排列，**作品**收成品，**临时**接收截图和录屏。每个图库有独立的搜索范围、标签和回收站。

## 图片内容检索

搜「海边的建筑」，文件名只有 `IMG_0001`、没打过标签的照片也能找到。支持叠加颜色、格式、评分等筛选条件。

![搜索「海边的建筑」的实际结果](docs/screenshots/showcase-search.jpg)

- **智能文件夹**　搜索后点「保存为智能文件夹」。新导入的图片完成索引后，符合条件的自动收录。
- **标签推荐**　根据已有人工标签推荐分类，支持批量确认、改选和拒绝。
- **本地模型**　Qwen3-VL-Embedding-2B，支持 [Apple Silicon / MLX](services/mlx-embedding/README.md) 和 [NVIDIA CUDA](services/cuda-embedding)。未启用模型时可按名称和标签搜索。

![标签推荐与批量审核](docs/screenshots/showcase-suggestions.jpg)

## Android App

在「照片」和「素材」之间左右滑动切换。支持按画面搜索，也能按相机、镜头、日期、评分和 GPS 筛选。

<p align="center">
  <img src="docs/screenshots/android-gallery.jpg" width="32%" alt="按拍摄日期浏览，角标显示评分和收藏" />
  <img src="docs/screenshots/android-viewer.jpg" width="32%" alt="大图查看、编辑、下载和分享" />
  <img src="docs/screenshots/android-selection.jpg" width="32%" alt="长按多选后批量加标签、评分或发送到素材" />
</p>

- **看图与编辑**　双指放大，左右切图。可收藏、编辑、下载原图到系统相册，或[分享最高 4K 的照片](docs/image-copy.md)。
- **批量整理**　长按进入多选，批量打标签、评分、下载，或把选中的照片移到素材库。

### 手机备份与释放空间

<p align="center">
  <img src="docs/screenshots/android-backup.jpg" width="32%" alt="手机备份和仅备份有摄影信息的照片开关" />
  <img src="docs/screenshots/android-conditions.jpg" width="32%" alt="选择备份目录、仅 Wi-Fi 上传和仅充电时备份" />
  <img src="docs/screenshots/android-cleanup.jpg" width="32%" alt="释放空间的时间范围与服务器已删除原图选项" />
</p>

- **按目录备份**　相机相册备份到「照片」，下载目录备份到「素材」。照片、视频和 RAW 保留原文件，可单独授权其他文件夹。
- **自动备份**　打开 App 时检查新增文件，可设为仅 Wi-Fi、仅充电时上传。「仅备份有摄影信息的照片」会跳过无相机信息的图片和视频。
- **释放手机空间**　按时间检查可清理的原件，确认后再删除。只想清理服务器上仍有备份的文件，请取消勾选「也清理服务器已删除的原图」。

## 桌面截图与录屏

Windows 和 macOS 支持区域截图、录屏。截图可加箭头、文字、序号和马赛克。断网时先存本机，恢复连接后上传到「临时」。

![桌面截图选区、矩形与箭头标注工具](docs/screenshots/desktop.jpg)

- **截图**　默认 `Ctrl + Alt + A`，Mac 也可用 `⌘ + ⌥ + A`。快捷键可改。
- **录屏**　Windows 用 `Ctrl + Alt + Shift + R`，Mac 用 `⌘ + ⌥ + Shift + R`，可选系统声音和麦克风。
- **原件拖出**　把原文件拖进其他应用。缩略图和预览缓存在本机，支持本机、局域网和公网连接切换。

## 素材管理

- **采集**　拖入文件、粘贴图片，或用 [Chrome 扩展](plugins/browser-capture/README.md) 按住 `Alt` 右击图片或视频，保留网页来源和描述。
- **导入**　批量分片上传、文件去重。[Eagle 迁移工具](apps/eagle-migrator/README.md)支持预检、断点恢复和逐项核验。
- **整理**　标签分组、颜色筛选、星级评分、批量编辑、私密隐藏、回收站恢复。大图放大时按区域加载。

![素材详情中的标签、评分、来源和图片属性](docs/screenshots/showcase-details.jpg)

### 查重清理

可按文件内容[查重](docs/library-duplicates.md)，也可按画面找缩放、压缩和跨格式副本。逐组比较，选定保留项后批量移入回收站。可开启「保护已知编辑版本」。

![查重清理中并排比较副本、选择保留项](docs/screenshots/duplicates.jpg)

## 照片管理

按拍摄日期浏览时间线，在 [GPS 地图](docs/photo-map.md)上按地点选片。支持 EXIF 筛选、相机与镜头[使用统计](docs/photo-statistics.md)。

<p align="center">
  <img src="docs/screenshots/showcase-photos.jpg" width="49%" alt="按拍摄月份排列的照片时间线" />
  <img src="docs/screenshots/showcase-map.jpg" width="49%" alt="地图地点聚合与照片列表" />
</p>

- **人物**　本地人脸识别，支持命名、合并和手动纠错。
- **连拍与相似照片**　分组浏览，对比清晰度，指定代表照片。
- **实况照片**　支持 [Apple Live Photos 与 Android Motion Photos](docs/live-photos.md)，保留静态原片和动态片段。

## 照片编辑

- **影调与色彩**　曝光、对比度、高光、阴影、色温、饱和度、HSL 八色混合器、RGB 曲线、三向色彩分级。
- **细节与构图**　去雾、明度与色彩降噪、锐化、颗粒、晕影、裁剪拉直、旋转和镜像。
- **滤镜与水印**　导入 CUBE / PNG LUT。摄影边框可显示机型、镜头、拍摄参数和署名，支持保存预设。

<p align="center">
  <img src="docs/screenshots/editor-zh.jpg" width="44%" alt="HSL 八色混合器" />
  <img src="docs/screenshots/showcase-editor-watermark.jpg" width="54%" alt="摄影水印模板和拍摄信息排版" />
</p>

支持撤销、重做、原图对比、自动保存草稿和批量套用参数。RAW、HEIC / HEIF 由服务端从原件渲染全尺寸成片。**编辑另存副本，保留原片**，照片库自动将两者归为一组。

## 安装

先[部署服务端](docs/operations-runbook.md)，由管理员创建账号。各账号数据独立，网页、桌面和手机连接同一服务。

| 平台            | 获取方式                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 网页            | 随服务端部署，默认入口 `http://localhost:8180`                                                                                                   |
| Windows / macOS | [主线源码 0.1.10](apps/desktop) · [旧版下载 v0.1.5](https://github.com/Seker800/SekerGallery/releases/tag/v0.1.5) 不含截录屏，也不支持当前编辑器 |
| Android         | [源码 0.9.41](apps/android) · GitHub Releases 暂无 APK                                                                                           |

<details>
<summary>从源码启动桌面端，或单独试用照片编辑器</summary>

在仓库根目录使用 Node.js 22.12+（22.x）与 npm 10，先运行 `npm ci`。

- 桌面端连接已部署的服务，运行 `npm run start --workspace @sekereagle/desktop`。
- 单独试用编辑器，运行 `npm run dev --workspace @sekereagle/web`，打开[本地样片](http://127.0.0.1:4173/dev/photo-editor)。成片只保存在当前浏览器。

</details>

跨库「发送到」是移动操作，成功后源项直接移除，不进回收站。升级前请备份数据库和原文件。

[支持格式](docs/camera-media.md) · [截图与摄影署名](docs/screenshots/README.md) · [隐私](PRIVACY.md) · [安全](SECURITY.md) · [贡献](CONTRIBUTING.md)

主体代码 [Apache-2.0](LICENSE) · MLX 服务 [GPL-3.0-only](services/mlx-embedding/LICENSE) · [第三方许可](THIRD_PARTY_NOTICES.md)。编辑器样片 © Hannes Röst，[CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)。

独立社区项目，不是 Eagle 官方产品。

<!-- 状态：现行 | 核验日期：2026-12-17 | 对应提交：4ffb8125 -->

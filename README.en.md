<h1 align="center">
  <img src="apps/web/src/assets/seker-gallery-logo.svg" width="36" align="absmiddle" alt="" />
  SekerGallery
</h1>

<p align="center">
  <strong>Self-hosted photo and asset management</strong><br />
  Local AI search · Web clipping · Screen capture · Photo editing · Phone backup
</p>

<p align="center">
  <a href="README.md">简体中文</a> · English<br />
  <a href="#installation">Install</a> · <a href="#android-app">Android App</a> · <a href="#desktop-capture">Desktop</a> · <a href="apps/eagle-migrator/README.md">Import from Eagle</a>
</p>

![Assets library and smart folders](docs/screenshots/workspace-en.jpg)

Keep references in **Assets**, browse **Photos** by capture date, collect finished pieces in **Works**, and send screenshots and recordings to **Temporary**. Each library has its own search, tags, and trash.

## Image search

Search for “buildings by the sea” to find even an untagged photo named `IMG_0001`. Narrow the results by color, format, or rating.

![Results for the Chinese query “海边的建筑”](docs/screenshots/showcase-search.jpg)

- **Smart folders** — Save a search as a smart folder. Matching imports appear automatically once indexed.
- **Tag suggestions** — Get recommendations based on images you’ve tagged. Accept, change, or dismiss them in batches.
- **Local inference** — Run Qwen3-VL-Embedding-2B on [Apple Silicon with MLX](services/mlx-embedding/README.md) or [NVIDIA CUDA](services/cuda-embedding). Filename and tag search work without a model.

![Reviewing tag suggestions in batches](docs/screenshots/showcase-suggestions.jpg)

## Android App

Swipe between Photos and Assets. Search by image content or filter by camera, lens, date, rating, and GPS.

<p align="center">
  <img src="docs/screenshots/android-gallery.jpg" width="32%" alt="Timeline with ratings and favorites" />
  <img src="docs/screenshots/android-viewer.jpg" width="32%" alt="Viewer with edit, download, and share actions" />
  <img src="docs/screenshots/android-selection.jpg" width="32%" alt="Multiple selection and batch actions" />
</p>

- **View and edit** — Pinch to zoom, swipe through shots, mark favorites, edit, download originals to the device gallery, or share [up to 4K](docs/image-copy.md) through Android.
- **Batch actions** — Long-press to select multiple items, then tag, rate, download, or move them to Assets.

### Back up originals and free up space

<p align="center">
  <img src="docs/screenshots/android-backup.jpg" width="32%" alt="Automatic backup and camera metadata filter" />
  <img src="docs/screenshots/android-conditions.jpg" width="32%" alt="Folder selection, Wi-Fi and charging requirements" />
  <img src="docs/screenshots/android-cleanup.jpg" width="32%" alt="Cleanup date range and option to include originals deleted on the server" />
</p>

- **Choose folders** — Send the camera roll to Photos and downloads to Assets. Back up photos, videos, and RAW files in their original quality. Grant access to additional folders individually.
- **Automatic backup** — Check for new files when the app opens. Require Wi-Fi or charging. The camera metadata filter skips videos and images without camera information.
- **Free up space** — Review local originals by age before confirming deletion. To remove only files still backed up, uncheck the option to include originals deleted on the server.

## Desktop capture

Capture a region or record video on Windows and macOS. Mark up screenshots with arrows, text, numbers, and pixelation. Offline captures stay on the device and upload to Temporary when the connection returns.

![Desktop capture with a selected region, rectangle, and arrow](docs/screenshots/desktop.jpg)

- **Screenshot** — Press `Ctrl + Alt + A` or, on Mac, `⌘ + ⌥ + A`. The shortcut is configurable.
- **Record** — Press `Ctrl + Alt + Shift + R` on Windows or `⌘ + ⌥ + Shift + R` on Mac. Choose system audio and microphone input.
- **Desktop integration** — Drag originals into other apps, cache thumbnails and previews, and switch between local, LAN, and public connections.

## Asset management

- **Collect** — Drop files, paste images, or use the [Chrome extension](plugins/browser-capture/README.md) to Alt-right-click an image or video and keep the source URL and description.
- **Import** — Upload batches with multipart transfers and file deduplication. The [Eagle importer](apps/eagle-migrator/README.md) supports preflight checks, resume, and per-file verification.
- **Organize** — Group tags, filter by color, rate, edit in batches, hide private items, and restore from Trash. Large images load in tiles as you zoom.

![Asset details with tags, rating, source, and file properties](docs/screenshots/showcase-details.jpg)

### Duplicate review

Find [identical files](docs/library-duplicates.md) or compare resized, compressed, and converted copies. Choose what to keep before moving duplicates to Trash in batches. You can protect known edits.

![Comparing duplicates and choosing which file to keep](docs/screenshots/duplicates.jpg)

## Photo management

Browse a timeline or pick a location on the [GPS map](docs/photo-map.md). Filter by EXIF and explore [camera and lens statistics](docs/photo-statistics.md).

<p align="center">
  <img src="docs/screenshots/showcase-photos.jpg" width="49%" alt="Photos grouped by capture month" />
  <img src="docs/screenshots/showcase-map.jpg" width="49%" alt="Location clusters and photos on the map" />
</p>

- **People** — Run face recognition locally. Name, merge, and correct groups.
- **Bursts and similar shots** — Compare sharpness and choose a cover for each group.
- **Motion** — Play [Apple Live Photos and Android Motion Photos](docs/live-photos.md) with the original stills and motion clips preserved.

## Photo editing

- **Tone and color** — Exposure, contrast, highlights, shadows, white balance, saturation, eight-channel HSL, RGB curves, and three-way color grading.
- **Detail and composition** — Dehaze, luminance and color noise reduction, sharpening, grain, vignette, cropping, straightening, rotation, and mirroring.
- **Filters and watermarks** — Import CUBE and PNG LUTs. Save frame presets with camera, lens, exposure settings, and photographer credit.

<p align="center">
  <img src="docs/screenshots/editor-en.jpg" width="44%" alt="Eight-channel HSL mixer" />
  <img src="docs/screenshots/showcase-editor-watermark.jpg" width="54%" alt="Watermark presets and camera information" />
</p>

Undo, redo, compare with the original, autosave drafts, and apply settings to a batch. The server renders full-resolution edits from RAW and HEIC/HEIF originals. **Edits save as separate copies.** Photos groups each copy with its original.

## Installation

[Deploy the server](docs/operations-runbook.md) and create accounts as an administrator. Each account has isolated data. Web, desktop, and Android clients connect to the same server.

| Platform        | Availability                                                                                                                                                                 |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web             | Included with the server at `http://localhost:8180` by default                                                                                                               |
| Windows / macOS | [Source 0.1.10](apps/desktop) · [Older release v0.1.5](https://github.com/Seker800/SekerGallery/releases/tag/v0.1.5) lacks screen capture and support for the current editor |
| Android         | [Source 0.9.41](apps/android) · No APK on GitHub Releases                                                                                                                    |

<details>
<summary>Run the desktop client or try the standalone photo editor</summary>

Run `npm ci` at the repository root with Node.js 22.x (22.12 or newer) and npm 10.

- Run `npm run start --workspace @sekereagle/desktop` to connect to a deployed server.
- Run `npm run dev --workspace @sekereagle/web` to open the [editor demo](http://127.0.0.1:4173/dev/photo-editor). Edits stay in the current browser.

</details>

**Send to** moves items between libraries. Once the destination accepts a file, the source item is removed without going through Trash. Back up the database and originals before upgrading.

[Media formats](docs/camera-media.md) · [Screenshot credits](docs/screenshots/README.md) · [Privacy](PRIVACY.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

Main project [Apache License 2.0](LICENSE) · MLX service [GPL-3.0-only](services/mlx-embedding/LICENSE) · [Third-party licenses](THIRD_PARTY_NOTICES.md). Editor photograph © Hannes Röst, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).

SekerGallery is an independent community project and is not an official Eagle product.

<!-- Status: current | Checked 2026-12-17 | Source revision 4ffb8125 -->

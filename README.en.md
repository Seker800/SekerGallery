<h1 align="center">
  <img src="apps/web/src/assets/seker-gallery-logo.svg" width="36" align="absmiddle" alt="" />
  SekerGallery
</h1>

<p align="center">
  <strong>A self-hosted, multi-user gallery with local AI search, photo editing, and screen capture.</strong>
</p>

<p align="center">
  <a href="README.md">简体中文</a> · English<br />
  <a href="#get-started">Get started</a> · <a href="#clients-and-releases">Clients</a> · <a href="apps/eagle-migrator/README.md">Import from Eagle</a>
</p>

![SekerGallery with the four library tabs, travel references, and smart folders in the Assets library](docs/screenshots/workspace-en.jpg)

Save a reference from the web and find it months later by describing what you remember. After a trip, pick your shots on a map, apply a look to the whole set, and move the finished edits to Works while keeping the originals in your photo timeline.

**New here? [Start with the web app](#get-started).** This page describes `main`. The [desktop downloads on GitHub](https://github.com/Seker800/SekerGallery/releases) predate the four-library layout and desktop capture tools.

## Four libraries for each user

- **Assets**　Drop reference files, paste images, or collect images and videos with their source URLs using the [Chrome extension](plugins/browser-capture/README.md).
- **Photos**　Browse camera originals, phone shots, and Live Photos by date, place, or person. Filter by camera, lens, and EXIF data.
- **Works**　Rate and tag finished photos, designs, and deliverables. Collect a series in a smart folder.
- **Temporary**　Keep screenshots, recordings, and unsorted files here. Preview desktop captures offline and let the queue upload them when the connection returns.

Each library has its own search scope, tags, and trash. **Send to moves the item.** Once the destination accepts it, the source item is removed without going through Trash. To keep both the original and the finished work, save an edited copy first and send that copy.

## Find an image by what you remember

An earlier demo library returned these results for **“buildings by the sea”** in Chinese. The first match was named `IMG_0001` and had no manual tags.

![Actual results for the Chinese query “海边的建筑” in the November 2026 demo library](docs/screenshots/showcase-search.jpg)

- **Save the search.** Combine a description with ratings or dates in a [smart folder](docs/semantic-smart-folders.md). New matches appear as images are indexed. Files stay where they are.
- **Reuse your own vocabulary.** The gallery suggests existing tags based on images you've already labeled. Accept, change, or dismiss suggestions in batches.
- **Review duplicates.** Find [identical files or visually similar copies](docs/library-duplicates.md) across sizes, compression levels, and formats. Compare them before moving any to Trash.

Content search runs **Qwen3-VL-Embedding-2B** locally with [MLX on Apple Silicon](services/mlx-embedding/README.md) or [NVIDIA CUDA](services/cuda-embedding). Filename and manual tag search remain available when the embedding service is offline.

## From a shoot to a finished set

Pick a location on the [map](docs/photo-map.md), compare sharpness in a burst, and choose a cover for the group. Play [Live Photos and Motion Photos](docs/live-photos.md), correct people groups, and explore [shooting statistics](docs/photo-statistics.md).

The [editor](docs/photo-editor.md) includes cropping, straightening, curves, HSL, color grading, LUTs, and watermarks. Zoom and pan to check details as you work. Drafts save automatically. Apply color settings and a watermark to a batch while keeping each shot’s own camera settings in its caption.

![HSL controls and a watermark preview in the web editor, with Fronalpstock by Hannes Röst](docs/screenshots/editor-en.jpg)

Edits leave the original intact. For RAW and HEIC/HEIF, adjust a preview and let the server render a full-resolution copy from the original. In the Photos library, the edit and its source appear in the same group. Download the original or copy a [shareable image up to 4096 pixels on the long edge](docs/image-copy.md).

## Get started

**Deploy the server first, then connect your clients.** The server manages imported files. An administrator creates accounts, each with isolated data. Public registration is closed.

1. Follow the [local deployment guide](docs/operations-runbook.md) for macOS and Docker Desktop. For development, use Node.js 22.x (22.12 or newer) and npm 10.
2. Start the services, create the first administrator, and open `http://localhost:8180`. Import a few photos or [check an existing Eagle library before migration](apps/eagle-migrator/README.md).
3. Back up the database and original files before upgrading. The client cache alone cannot restore your library.

**Try the editor without a server.** From the repository root, run the commands below, open the [local editor](http://127.0.0.1:4173/dev/photo-editor), and select **Use high-resolution photograph**. This demo saves only in the current browser.

```sh
npm ci
npm run dev --workspace @sekereagle/web
```

## Clients and releases

> In active development · Checked 2026-12-17 against [bf25c6e4](https://github.com/Seker800/SekerGallery/commit/bf25c6e4cb3472bedabbd925a3a5c7c080db9cef)

| Platform                        | Availability                                                                                                                                                                                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Web                             | Served with the backend. The main interface for all four libraries, search, organization, and editing. Available in English and Simplified Chinese.                                                                                                                                        |
| [macOS / Windows](apps/desktop) | Source version **0.1.10** includes local caching, dragging originals to other apps, and a capture queue. [Public release v0.1.5](https://github.com/Seker800/SekerGallery/releases/tag/v0.1.5) still uses SekerEagle filenames and lacks support for the current capture tools and editor. |
| [Android](apps/android)         | Source version **0.9.41** supports browsing, camera roll backup, original downloads, and system sharing. No APK is available on GitHub Releases.                                                                                                                                           |

To try the current desktop features, deploy a server from the same revision. Install dependencies at the repository root, then run `npm run start --workspace @sekereagle/desktop`.

[Media formats](docs/camera-media.md) · [Screenshots and credits](docs/screenshots/README.md) · [Privacy](PRIVACY.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

The main project uses the [Apache License 2.0](LICENSE). The MLX service uses [GPL-3.0-only](services/mlx-embedding/LICENSE). [Third-party software and models](THIRD_PARTY_NOTICES.md) and photographs retain their respective licenses. Editor photograph © Hannes Röst, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).

SekerGallery is an independent community project and is not an official Eagle product.

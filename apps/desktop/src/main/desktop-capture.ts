import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  screen,
  session,
  shell,
  systemPreferences,
  Tray,
  type DesktopCapturerSource,
  type IpcMainInvokeEvent,
  type Session,
} from 'electron';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { CAMERA_MAX_IMAGE_BYTES, CAMERA_MAX_VIDEO_DURATION_MS } from '@sekereagle/library-core';
import { permitsCapturePermission } from '../shared/capture-permissions';
import type { CaptureMode } from '../shared/capture-bridge';
import type { AuthenticatedIdentity } from './authenticated-owner';
import { CaptureQueue } from './capture-queue';
import { identifyCaptureAccount, type CaptureCredentials } from './capture-upload';
import type { DesktopContext } from './desktop-context';

const accessCookieName = 'sekereagle_access';
const screenshotKey = 'CommandOrControl+Alt+Shift+A';
const recordingKey = 'CommandOrControl+Alt+Shift+R';
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

type RecordingFile = Awaited<ReturnType<CaptureQueue['create']>>;
type Recording = {
  file: RecordingFile;
  systemAudio: boolean;
  microphone: boolean;
  granted: boolean;
  visibleSince?: number;
  timer?: ReturnType<typeof setTimeout>;
};
type Overlay = {
  window: BrowserWindow;
  identity: AuthenticatedIdentity;
  image: Buffer;
  mode: CaptureMode;
  source: DesktopCapturerSource;
  recording?: Recording;
  saving: boolean;
};

export function registerDesktopCapture(context: DesktopContext, browserSession: Session) {
  if (!['darwin', 'win32'].includes(process.platform)) return;
  const english = context.desktopLocale === 'en-US';
  const message = (zh: string, en: string) => (english ? en : zh);
  const capturePage = path.join(__dirname, 'capture', 'index.html');
  const trustedPage = pathToFileURL(capturePage).href;
  const localSession = session.fromPartition('desktop-capture', { cache: false });
  let overlay: Overlay | null = null;
  let opening = false;
  let known: CaptureCredentials | null = null;
  const audioSupported =
    process.platform === 'win32' ||
    (process.platform === 'darwin' && Number(process.getSystemVersion().split('.')[0]) >= 14);

  async function browserCookie(origin: string) {
    const [entry] = await browserSession.cookies.get({
      url: origin + '/api/auth/me',
      name: accessCookieName,
    });
    return entry ? `${accessCookieName}=${entry.value}` : null;
  }
  async function credentials(useCached = false): Promise<CaptureCredentials | null> {
    const origin = new URL(context.serverUrl).origin;
    // Refresh in the regular session, then pin a single cookie before verifying the
    // exact account used by every subsequent request in the upload attempt.
    if (!useCached) {
      const response = await context
        .currentBrowserSession()
        .fetch('/api/auth/me', {
          signal: AbortSignal.timeout(5000),
          redirect: 'error',
        })
        .catch(() => null);
      await response?.body?.cancel().catch(() => undefined);
    }
    const cookie = await browserCookie(origin);
    if (!cookie || origin !== new URL(context.serverUrl).origin) return null;
    if (useCached && known?.origin === origin && known.cookie === cookie) return known;
    const identity = await identifyCaptureAccount(origin, cookie).catch(() => null);
    if (
      !identity ||
      cookie !== (await browserCookie(origin)) ||
      origin !== new URL(context.serverUrl).origin
    )
      return null;
    known = { origin, cookie, identity };
    return known;
  }

  function notify(body: string) {
    if (Notification.isSupported()) new Notification({ title: 'SekerGallery', body }).show();
  }
  const queue = new CaptureQueue(
    path.join(app.getPath('userData'), 'Captures'),
    () => credentials(),
    (event) => {
      if (event === 'stored')
        notify(
          message('已保存到本机，正在上传到「临时」。', 'Saved locally. Uploading to Temporary.'),
        );
      if (event === 'uploaded') notify(message('已存入「临时」。', 'Saved to Temporary.'));
      if (event === 'retry')
        notify(
          message(
            '上传未完成，文件已保留，会自动重试。',
            'Upload pending. Your file is saved and will retry.',
          ),
        );
    },
  );

  const icon = nativeImage
    .createFromPath(path.join(__dirname, 'capture-tray.png'))
    .resize({ width: 18 });
  const tray = new Tray(icon);
  tray.setToolTip('SekerGallery');
  const screenshotRegistered = globalShortcut.register(
    screenshotKey,
    () => void launch('screenshot'),
  );
  const recordingRegistered = globalShortcut.register(recordingKey, () => void launch('recording'));
  let counter: ReturnType<typeof setInterval> | undefined;
  function refreshTray() {
    const active = overlay?.recording?.visibleSince;
    const seconds = active ? Math.floor((Date.now() - active) / 1000) : 0;
    const elapsed = [Math.floor(seconds / 60), seconds % 60]
      .map((part) => String(part).padStart(2, '0'))
      .join(':');
    if (process.platform === 'darwin') tray.setTitle(active ? ` ● ${elapsed}` : '');
    tray.setToolTip(active ? `SekerGallery · ${elapsed}` : 'SekerGallery');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: message('截图', 'Screenshot'),
          enabled: !active,
          ...(screenshotRegistered
            ? { accelerator: screenshotKey, registerAccelerator: false }
            : {}),
          click: () => {
            void launch('screenshot');
          },
        },
        {
          label: active
            ? message(`停止录屏 ${elapsed}`, `Stop recording ${elapsed}`)
            : message('录屏', 'Record screen'),
          ...(recordingRegistered ? { accelerator: recordingKey, registerAccelerator: false } : {}),
          click: () => {
            void launch('recording');
          },
        },
        { type: 'separator' },
        {
          label: message('打开本机截录屏目录', 'Open local captures'),
          click: () => {
            void mkdir(queue.directory, { recursive: true, mode: 0o700 })
              .then(() => shell.openPath(queue.directory))
              .catch(() => undefined);
          },
        },
        { label: message('重试上传', 'Retry uploads'), click: () => queue.kick() },
        {
          label: message('打开图库', 'Open Gallery'),
          click: () => {
            context.mainWindow?.restore();
            context.mainWindow?.show();
            context.mainWindow?.focus();
          },
        },
      ]),
    );
  }
  refreshTray();
  app.on('before-quit', () => {
    queue.stop();
    clearInterval(counter);
    globalShortcut.unregister(screenshotKey);
    globalShortcut.unregister(recordingKey);
    tray.destroy();
  });
  const onCookieChanged = () => {
    queue.kick();
  };
  browserSession.cookies.on('changed', onCookieChanged);
  queue.kick();
  // Scope the offline fast path to the exact cookie that originally authenticated it.
  void credentials().catch(() => null);
  browserSession.cookies.on('changed', (_event, cookie, _cause, removed) => {
    if (cookie.name === accessCookieName && !removed) void credentials(true).catch(() => null);
  });

  function isTrusted(event: IpcMainInvokeEvent) {
    if (
      !overlay ||
      event.sender !== overlay.window.webContents ||
      event.senderFrame !== event.sender.mainFrame ||
      event.senderFrame.url !== trustedPage
    )
      throw new Error('拒绝不受信任的截录屏操作。');
    return overlay;
  }
  function allowPermission(
    contents: Electron.WebContents | null,
    permission: string,
    mediaTypes: readonly string[],
  ) {
    const active = overlay?.recording;
    return (
      !!active &&
      contents === overlay?.window.webContents &&
      contents?.mainFrame.url === trustedPage &&
      permitsCapturePermission(active, permission, mediaTypes)
    );
  }
  localSession.setPermissionCheckHandler((contents, perm, _origin, details) =>
    allowPermission(
      contents,
      perm,
      details.mediaType === 'unknown' || !details.mediaType ? [] : [details.mediaType],
    ),
  );
  localSession.setPermissionRequestHandler((contents, perm, callback, details) =>
    callback(
      details.isMainFrame &&
        details.requestingUrl === trustedPage &&
        allowPermission(contents, perm, 'mediaTypes' in details ? (details.mediaTypes ?? []) : []),
    ),
  );
  localSession.setDisplayMediaRequestHandler((request, callback) => {
    const active = overlay?.recording;
    if (
      !overlay ||
      !active ||
      active.granted ||
      !request.videoRequested ||
      request.frame !== overlay.window.webContents.mainFrame ||
      request.frame.url !== trustedPage
    ) {
      callback({});
      return;
    }
    active.granted = true;
    callback({
      video: overlay.source,
      ...(active.systemAudio && request.audioRequested ? { audio: 'loopback' } : {}),
    });
  });

  async function launch(mode: CaptureMode) {
    if (overlay?.recording?.visibleSince) {
      if (mode === 'recording') overlay.window.webContents.send('capture:stop');
      return;
    }
    if (overlay) {
      overlay.window.focus();
      return;
    }
    if (opening) return;
    opening = true;
    try {
      const auth = (await credentials(true)) ?? (await credentials());
      if (!auth)
        throw new Error(
          message('请先登录 SekerGallery，再使用截录屏。', 'Sign in to SekerGallery to capture.'),
        );
      if (
        process.platform === 'darwin' &&
        ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))
      )
        throw new Error(
          message(
            '请在系统设置的屏幕录制权限中允许 SekerGallery。',
            'Allow SekerGallery in Screen Recording settings.',
          ),
        );
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const dimensions = {
        width: Math.round(display.size.width * display.scaleFactor),
        height: Math.round(display.size.height * display.scaleFactor),
      };
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: dimensions,
      });
      const source =
        sources.find((item) => item.display_id === String(display.id)) ??
        (sources.length === 1 ? sources[0] : undefined);
      if (!source || source.thumbnail.isEmpty())
        throw new Error(
          message(
            '无法读取当前屏幕，请检查屏幕录制权限。',
            'Could not capture this display. Check Screen Recording permissions.',
          ),
        );
      const window = new BrowserWindow({
        ...display.bounds,
        show: false,
        frame: false,
        resizable: false,
        movable: false,
        fullscreenable: false,
        skipTaskbar: true,
        enableLargerThanScreen: true,
        webPreferences: {
          session: localSession,
          preload: path.join(__dirname, 'capture-preload.cjs'),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          backgroundThrottling: false,
          devTools: false,
        },
      });
      overlay = {
        window,
        identity: auth.identity,
        image: source.thumbnail.toPNG(),
        mode,
        source,
        saving: false,
      };
      window.setMenu(null);
      window.setAlwaysOnTop(true, 'screen-saver');
      if (process.platform === 'darwin')
        window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      window.webContents.on('will-navigate', (event) => event.preventDefault());
      window.webContents.on('will-attach-webview', (event) => event.preventDefault());
      window.on('closed', () => {
        if (overlay?.window !== window) return;
        const recording = overlay.recording;
        clearTimeout(recording?.timer);
        if (recording) void recording.file.abort().catch(() => undefined);
        overlay = null;
        clearInterval(counter);
        if (!tray.isDestroyed()) refreshTray();
      });
      window.once('ready-to-show', () => {
        window.show();
        window.focus();
      });
      await window.loadFile(capturePage).catch((error: unknown) => {
        window.destroy();
        throw error;
      });
    } catch (error) {
      dialog.showErrorBox('SekerGallery', error instanceof Error ? error.message : String(error));
    } finally {
      opening = false;
    }
  }

  ipcMain.handle('capture:preview', (event) => {
    const active = isTrusted(event);
    return {
      image: Uint8Array.from(active.image),
      mode: active.mode,
      isEnglish: english,
      systemAudio: audioSupported,
    };
  });
  ipcMain.handle('capture:screenshot', async (event, value: unknown) => {
    const active = isTrusted(event);
    if (
      !(value instanceof ArrayBuffer) ||
      value.byteLength > CAMERA_MAX_IMAGE_BYTES ||
      active.saving ||
      active.recording
    )
      throw new Error('无法保存此截图。');
    const bytes = Buffer.from(value);
    if (!bytes.subarray(0, pngSignature.length).equals(pngSignature))
      throw new Error('截图格式无效。');
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) throw new Error('截图内容无效。');
    active.saving = true;
    try {
      const file = await queue.create(active.identity, 'image/png');
      try {
        await file.append(bytes);
        await file.finish();
      } catch (error) {
        await file.abort();
        throw error;
      }
      clipboard.writeImage(image);
      active.window.close();
    } finally {
      active.saving = false;
    }
  });
  ipcMain.handle('capture:cancel', (event) => {
    const active = isTrusted(event);
    if (!active.recording && !active.saving) active.window.close();
  });
  ipcMain.handle(
    'capture:start-recording',
    async (event, mime: unknown, systemAudio: unknown, microphone: unknown) => {
      const active = isTrusted(event);
      if (
        active.saving ||
        active.recording ||
        typeof mime !== 'string' ||
        !/^video\/mp4(?:;codecs=[a-z0-9.,]+)?$/i.test(mime) ||
        typeof systemAudio !== 'boolean' ||
        typeof microphone !== 'boolean' ||
        (systemAudio && !audioSupported)
      )
        throw new Error('录屏设置无效。');
      active.saving = true;
      try {
        if (
          process.platform === 'darwin' &&
          microphone &&
          !(await systemPreferences.askForMediaAccess('microphone'))
        )
          throw new Error('未取得麦克风权限。');
        const file = await queue.create(active.identity, 'video/mp4');
        if (overlay !== active) {
          await file.abort();
          return;
        }
        active.recording = { file, systemAudio, microphone, granted: false };
      } finally {
        active.saving = false;
      }
    },
  );
  ipcMain.handle('capture:hide-recording', async (event) => {
    const active = isTrusted(event);
    const recording = active.recording;
    if (!recording?.granted || recording.visibleSince) throw new Error('录屏尚未就绪。');
    active.window.hide();
    // Let the compositor remove the frozen selection overlay before the first encoded frame.
    await new Promise((resolve) => setTimeout(resolve, 160));
    recording.visibleSince = Date.now();
    recording.timer = setTimeout(() => {
      if (!active.window.isDestroyed()) active.window.webContents.send('capture:stop');
    }, CAMERA_MAX_VIDEO_DURATION_MS);
    refreshTray();
    counter = setInterval(refreshTray, 1000);
  });
  ipcMain.handle('capture:record-chunk', async (event, value: unknown) => {
    const active = isTrusted(event);
    if (
      !active.recording?.visibleSince ||
      !(value instanceof ArrayBuffer) ||
      !value.byteLength ||
      active.saving
    )
      throw new Error('录屏数据无效。');
    active.saving = true;
    try {
      await active.recording.file.append(Buffer.from(value));
    } finally {
      active.saving = false;
    }
  });
  ipcMain.handle('capture:finish-recording', async (event) => {
    const active = isTrusted(event);
    const recording = active.recording;
    if (!recording?.visibleSince || active.saving) throw new Error('录屏尚未完成。');
    active.saving = true;
    try {
      await recording.file.finish();
      clearTimeout(recording.timer);
      active.recording = undefined;
      active.window.close();
    } finally {
      active.saving = false;
    }
  });
  ipcMain.handle('capture:abort-recording', async (event) => {
    const active = isTrusted(event);
    if (!active.recording || active.saving) return;
    clearTimeout(active.recording.timer);
    clearInterval(counter);
    const file = active.recording.file;
    const interrupted = !!active.recording.visibleSince;
    active.recording = undefined;
    await file.abort();
    refreshTray();
    active.window.show();
    active.window.focus();
    if (interrupted)
      notify(
        message(
          '录屏中断，可在本机截录屏目录检查已写入文件。',
          'Recording interrupted. Check the local captures folder.',
        ),
      );
  });
}

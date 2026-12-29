import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  MenuItem,
  nativeImage,
  Notification,
  screen,
  session,
  shell,
  systemPreferences,
  Tray,
  type DesktopCapturerSource,
  type Display,
  type IpcMainInvokeEvent,
  type Session,
} from 'electron';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { CAMERA_MAX_IMAGE_BYTES, CAMERA_MAX_VIDEO_DURATION_MS } from '@sekereagle/library-core';
import { permitsCapturePermission } from '../shared/capture-permissions';
import { captureMacFrame } from './capture-frame';
import type { CaptureFrame, CaptureMode } from '../shared/capture-bridge';
import type { Region } from '../shared/capture-pixels';
import { captureCookieFingerprint, type CaptureDelivery } from './capture-delivery';
import { openCapturePreferences } from './capture-preferences';
import { screenshotAccelerators, screenshotKeys, type ScreenshotKey } from './capture-shortcuts';
import { CaptureLocalSession } from './capture-local-session';
import { registerCaptureWorkspace } from './capture-workspace-ipc';
import { CaptureQueue } from './capture-queue';
import { identifyCaptureAccount, type CaptureCredentials } from './capture-upload';
import type { DesktopContext } from './desktop-context';
import { readRecordingRegion, toDisplayRegion } from './recording-layout';
import { prepareRecordingWindows, type RecordingWindows } from './recording-windows';

const accessCookieName = 'sekereagle_access';
const refreshCookieName = 'sekereagle_refresh';
const recordingKey = 'CommandOrControl+Alt+Shift+R';
const defaultRecordingBufferBytes = 64 * 1024 * 1024;
const configuredRecordingBufferBytes = Number(process.env.SEKEREAGLE_CAPTURE_MAX_PENDING_BYTES);
const recordingBufferBytes =
  Number.isSafeInteger(configuredRecordingBufferBytes) && configuredRecordingBufferBytes > 0
    ? configuredRecordingBufferBytes
    : defaultRecordingBufferBytes;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

type RecordingFile = Awaited<ReturnType<CaptureQueue['create']>>;
type Recording = {
  file: RecordingFile;
  systemAudio: boolean;
  microphone: boolean;
  granted: boolean;
  region: Region;
  windows?: RecordingWindows;
  stopping?: boolean;
  visibleSince?: number;
  timer?: ReturnType<typeof setTimeout>;
};
type Overlay = {
  window: BrowserWindow;
  delivery: Promise<CaptureDelivery>;
  frame?: CaptureFrame;
  frameSize: Electron.Size;
  mode: CaptureMode;
  source: DesktopCapturerSource;
  display: Display;
  recording?: Recording;
  saving: boolean;
};

export function registerDesktopCapture(context: DesktopContext, browserSession: Session) {
  if (!['darwin', 'win32'].includes(process.platform)) return;
  const mac = process.platform === 'darwin';
  const english = context.desktopLocale === 'en-US';
  const message = (zh: string, en: string) => (english ? en : zh);
  const capturePage = path.join(__dirname, 'capture', 'index.html');
  const trustedPage = pathToFileURL(capturePage).href;
  const localSession = session.fromPartition('desktop-capture', { cache: false });
  let overlay: Overlay | null = null;
  let opening = false;
  let localWindow: BrowserWindow | null = null;
  const localUrl = 'sekereagle-app://connection/captures';
  const localSessionBinding = new CaptureLocalSession(
    path.join(app.getPath('userData'), 'capture-account.json'),
  );
  function captureChanged() {
    for (const window of [context.mainWindow, localWindow]) {
      if (window && !window.isDestroyed())
        window.webContents.send('desktop:local-captures-changed');
    }
  }
  function showLocalCaptures() {
    if (localWindow && !localWindow.isDestroyed()) {
      localWindow.focus();
      return;
    }
    const window = new BrowserWindow({
      width: 790,
      height: 590,
      title: message('临时', 'Temporary'),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    localWindow = window;
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.on('closed', () => {
      if (localWindow === window) localWindow = null;
      captureChanged();
    });
    void window.loadURL(localUrl);
  }
  let quitAfterRecording = false;
  let known: CaptureCredentials | null = null;
  let authorization: {
    origin: string;
    cookie: string | null;
    promise: Promise<CaptureCredentials | null>;
  } | null = null;
  const audioSupported =
    process.platform === 'win32' ||
    (process.platform === 'darwin' && Number(process.getSystemVersion().split('.')[0]) >= 14);

  async function browserRefreshCookie(origin: string) {
    const [entry] = await browserSession.cookies.get({
      url: origin + '/api/auth/refresh',
      name: refreshCookieName,
    });
    return entry ? `${refreshCookieName}=${entry.value}` : null;
  }

  async function browserCookie(origin: string) {
    const [entry] = await browserSession.cookies.get({
      url: origin + '/api/auth/me',
      name: accessCookieName,
    });
    return entry ? `${accessCookieName}=${entry.value}` : null;
  }
  async function identifyCookie(origin: string, cookie: string | null) {
    if (!cookie || origin !== new URL(context.serverUrl).origin) return null;
    const refresh = await browserRefreshCookie(origin);
    const identity = await identifyCaptureAccount(origin, cookie).catch(() => null);
    if (
      !identity ||
      cookie !== (await browserCookie(origin)) ||
      refresh !== (await browserRefreshCookie(origin)) ||
      origin !== new URL(context.serverUrl).origin
    )
      return null;
    const verified = { origin, cookie, identity };
    known = verified;
    await localSessionBinding.remember(origin, identity, cookie, refresh);
    captureChanged();
    return verified;
  }

  async function credentials(): Promise<CaptureCredentials | null> {
    const origin = new URL(context.serverUrl).origin;
    const cookie = await browserCookie(origin);
    if (cookie && known?.origin === origin && known.cookie === cookie) return known;
    if (authorization?.origin === origin && authorization.cookie === cookie)
      return authorization.promise;
    const promise = (async () => {
      const identity = await identifyCookie(origin, cookie);
      if (identity) return identity;
      const [refresh] = await browserSession.cookies.get({
        url: origin + '/api/auth/refresh',
        name: refreshCookieName,
      });
      if (!refresh || origin !== new URL(context.serverUrl).origin) return null;
      const response = await context
        .currentBrowserSession()
        .refreshSession()
        .catch(() => null);
      if (!response?.ok) return null;
      return identifyCookie(origin, await browserCookie(origin));
    })();
    authorization = { origin, cookie, promise };
    try {
      return await promise;
    } finally {
      if (authorization?.promise === promise) authorization = null;
    }
  }

  async function localAuthorization(origin = new URL(context.serverUrl).origin) {
    const connection = context.connectionService?.current();
    if (connection?.active && connection.active.url !== origin) return null;
    if (
      connection &&
      !connection.active &&
      origin !== (await localSessionBinding.offlineOrigin(connection.settings))
    )
      return null;
    const [cookie, refresh] = await Promise.all([
      browserCookie(origin),
      browserRefreshCookie(origin),
    ]);
    const identity = await localSessionBinding.resolve(origin, cookie, refresh);
    if (!identity || origin !== new URL(context.serverUrl).origin) return null;
    return cookie ? { identity, origin, cookie } : identity;
  }

  async function captureDelivery(origin: string, deploymentId?: string): Promise<CaptureDelivery> {
    const cookie = await browserCookie(origin);
    const auth = await localAuthorization(origin);
    if (auth) return { identity: 'identity' in auth ? auth.identity : auth };
    return {
      pending: {
        origin,
        deploymentId,
        ...(cookie ? { cookieFingerprint: captureCookieFingerprint(cookie) } : {}),
      },
    };
  }

  function notify(body: string) {
    if (Notification.isSupported()) new Notification({ title: 'SekerGallery', body }).show();
  }
  const queue = new CaptureQueue(
    path.join(app.getPath('userData'), 'Captures'),
    credentials,
    (event) => {
      if (event === 'local')
        notify(
          message(
            '截录屏已存本机。可从「本机临时」打开。',
            'Saved locally. Open local Temporary to use the file.',
          ),
        );
      if (event === 'retry')
        notify(
          message(
            '上传未完成，文件已保留，会自动重试。',
            'Upload pending. Your file is saved and will retry.',
          ),
        );
    },
    captureChanged,
  );
  ipcMain.handle('desktop:open-local-captures', (event) => {
    context.assertTrustedConnectionSender(event);
    showLocalCaptures();
  });
  const appIcon = nativeImage.createFromPath(path.join(__dirname, 'capture-tray.png'));
  const { handleLocalMedia, captureDrag } = registerCaptureWorkspace(
    context,
    queue,
    localAuthorization,
    () => localWindow,
    appIcon.resize({ width: 32 }),
  );

  const icon = appIcon.resize({ width: 18 });
  const tray = new Tray(icon);
  tray.setToolTip('SekerGallery');
  const preferences = openCapturePreferences(app.getPath('userData'));
  let activeScreenshotKeys: string[] = [];
  function registerScreenshotKeys(key: ScreenshotKey, firstRun = false) {
    const requested = screenshotAccelerators(process.platform, key);
    const registered = requested.filter(
      (accelerator) =>
        activeScreenshotKeys.includes(accelerator) ||
        globalShortcut.register(accelerator, () => void launch('screenshot')),
    );
    if (registered.length) {
      for (const accelerator of activeScreenshotKeys) {
        if (!registered.includes(accelerator)) globalShortcut.unregister(accelerator);
      }
      activeScreenshotKeys = registered;
      if (key !== preferences.current.screenshotKey) preferences.update({ screenshotKey: key });
    }
    if (registered.length < requested.length) {
      const occupied = requested
        .filter((accelerator) => !registered.includes(accelerator))
        .join(' / ');
      const description = message(
        `截图快捷键 ${occupied} 被占用，可在菜单栏更换；也可以直接点截图。`,
        `${occupied} is in use. Choose a shortcut or take a screenshot from the tray.`,
      );
      if (firstRun) notify(description);
      else void dialog.showMessageBox({ type: 'warning', message: description });
    }
  }
  registerScreenshotKeys(preferences.current.screenshotKey, true);
  const recordingRegistered = globalShortcut.register(recordingKey, () => void launch('recording'));
  if (!recordingRegistered)
    notify(
      message(
        '录屏快捷键被占用，可从菜单栏开始和停止。',
        'Recording shortcut is in use. Use the tray to start and stop.',
      ),
    );
  const loginOptions = mac
    ? {}
    : {
        ...(process.env.PORTABLE_EXECUTABLE_FILE
          ? { path: process.env.PORTABLE_EXECUTABLE_FILE }
          : {}),
        args: ['--capture-background'],
      };
  function setLaunchAtLogin(enabled: boolean) {
    try {
      app.setLoginItemSettings({ ...loginOptions, openAtLogin: enabled });
      preferences.update({ launchAtLogin: enabled });
    } catch {
      notify(message('无法更新系统登录项。', 'Could not update the system login item.'));
    }
  }
  if (app.isPackaged && preferences.current.launchAtLogin === null) setLaunchAtLogin(true);
  const startRecordingItem = new MenuItem({
    label: message('开始录屏…', 'Start recording…'),
    click: () => void launch('recording'),
  });
  const stopRecordingItem = new MenuItem({
    label: message('停止录屏', 'Stop recording'),
    enabled: false,
    click: () => {
      if (overlay) stopRecording(overlay);
    },
  });
  const captureMenu = new Menu();
  captureMenu.append(
    new MenuItem({
      label: message('截图…', 'Take a screenshot…'),
      click: () => void launch('screenshot'),
    }),
  );
  captureMenu.append(startRecordingItem);
  captureMenu.append(stopRecordingItem);
  const applicationMenu = Menu.getApplicationMenu() ?? new Menu();
  applicationMenu.insert(
    Math.max(0, applicationMenu.items.length - 1),
    new MenuItem({
      label: message('截录屏', 'Capture'),
      submenu: captureMenu,
    }),
  );
  Menu.setApplicationMenu(applicationMenu);
  let counter: ReturnType<typeof setInterval> | undefined;
  function updateTrayClock() {
    const active = overlay?.recording?.visibleSince;
    const seconds = active ? Math.floor((Date.now() - active) / 1000) : 0;
    const elapsed = [Math.floor(seconds / 60), seconds % 60]
      .map((part) => String(part).padStart(2, '0'))
      .join(':');
    if (process.platform === 'darwin') tray.setTitle(active ? ` ● ${elapsed}` : '');
    tray.setToolTip(active ? `SekerGallery · ${elapsed}` : 'SekerGallery');
  }
  function refreshTray() {
    const active = overlay?.recording?.visibleSince;
    startRecordingItem.enabled = !active;
    stopRecordingItem.enabled = !!active && !overlay?.recording?.stopping;
    updateTrayClock();
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: preferences.current.introduced
            ? message('截图', 'Screenshot')
            : message('试截一张', 'Try a screenshot'),
          ...(activeScreenshotKeys.length
            ? { accelerator: activeScreenshotKeys[0], registerAccelerator: false }
            : {}),
          click: () => {
            void launch('screenshot');
          },
        },
        {
          label: overlay?.recording?.stopping
            ? message('正在保存录屏…', 'Saving recording…')
            : active
              ? message('停止录屏', 'Stop recording')
              : message('录屏', 'Record screen'),
          enabled: !overlay?.recording?.stopping,
          ...(recordingRegistered ? { accelerator: recordingKey, registerAccelerator: false } : {}),
          click: () => {
            void launch('recording');
          },
        },
        {
          label: message('截图快捷键', 'Screenshot shortcut'),
          submenu: screenshotKeys.map((key) => ({
            label: mac ? `Ctrl / Cmd + Alt + ${key}` : `Ctrl + Alt + ${key}`,
            type: 'radio',
            checked: preferences.current.screenshotKey === key,
            click: () => {
              registerScreenshotKeys(key);
              refreshTray();
            },
          })),
        },
        {
          label: message('登录系统时启动', 'Launch at login'),
          type: 'checkbox',
          enabled: app.isPackaged,
          checked: app.isPackaged && app.getLoginItemSettings(loginOptions).openAtLogin,
          click: (item) => {
            setLaunchAtLogin(item.checked);
            refreshTray();
          },
        },
        { type: 'separator' },
        {
          label: message('打开本机「临时」', 'Open local Temporary'),
          click: showLocalCaptures,
        },
        {
          label: message('查看录屏恢复文件', 'Show recording recovery files'),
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
        { role: 'quit', label: message('退出 SekerGallery', 'Quit SekerGallery') },
      ]),
    );
  }
  refreshTray();
  app.prependListener('before-quit', (event: Electron.Event) => {
    if (overlay?.recording?.visibleSince) {
      event.preventDefault();
      quitAfterRecording = true;
      stopRecording(overlay);
    }
  });
  app.on('will-quit', () => {
    queue.stop();
    clearInterval(counter);
    for (const accelerator of activeScreenshotKeys) globalShortcut.unregister(accelerator);
    globalShortcut.unregister(recordingKey);
    tray.destroy();
  });
  browserSession.cookies.on('changed', (_event, cookie, _cause, removed) => {
    if (cookie.name !== accessCookieName && cookie.name !== refreshCookieName) return;
    captureChanged();
    queue.kick();
    if (!removed) void credentials().catch(() => null);
  });
  ipcMain.on('desktop:network-online', (event) => {
    try {
      context.assertTrustedIpcSender(event);
      queue.kick();
    } catch {
      if (event.sender === localWindow?.webContents) queue.kick();
    }
  });
  queue.kick();
  void credentials().catch(() => null);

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

  async function showScreenPermission() {
    const { response } = await dialog.showMessageBox({
      title: 'SekerGallery',
      type: 'warning',
      message: message(
        '请允许 SekerGallery 录制屏幕。',
        'Allow SekerGallery to record the screen.',
      ),
      detail: message(
        '在「录屏与系统录音」中授权，然后退出并重新打开 SekerGallery，再按截图快捷键试截一张。',
        'Grant access under Screen & System Audio Recording, quit and reopen SekerGallery, then try the shortcut again.',
      ),
      buttons: [message('打开系统设置', 'Open System Settings'), message('取消', 'Cancel')],
      cancelId: 1,
    });
    if (response === 0) {
      await shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      );
    }
  }

  function stopRecording(active: Overlay) {
    const recording = active.recording;
    if (!recording?.visibleSince || recording.stopping) return;
    recording.stopping = true;
    recording.windows?.stopping();
    active.window.webContents.send('capture:stop');
    refreshTray();
  }

  async function launch(mode: CaptureMode) {
    if (overlay?.recording?.visibleSince) {
      stopRecording(overlay);
      return;
    }
    if (overlay) {
      overlay.window.focus();
      return;
    }
    if (opening) return;
    opening = true;
    try {
      if (
        mac &&
        ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))
      ) {
        await showScreenPermission();
        return;
      }
      const origin = new URL(context.serverUrl).origin;
      const deploymentId = context.connectionService?.current()?.settings.deploymentId ?? undefined;
      const delivery = captureDelivery(origin, deploymentId).catch(() => ({}));
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const dimensions = {
        width: Math.round(display.size.width * display.scaleFactor),
        height: Math.round(display.size.height * display.scaleFactor),
      };
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: mac ? { width: 0, height: 0 } : dimensions,
      });
      const source =
        sources.find((item) => item.display_id === String(display.id)) ??
        (sources.length === 1 ? sources[0] : undefined);
      if (!source || (!mac && source.thumbnail.isEmpty())) {
        if (mac && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
          await showScreenPermission();
          return;
        }
        throw new Error(message('无法读取当前屏幕。', 'Could not capture this display.'));
      }
      const frame: CaptureFrame = mac
        ? await captureMacFrame(display.bounds)
        : { format: 'bgra', bytes: source.thumbnail.toBitmap(), ...source.thumbnail.getSize() };
      const frameSize = { width: frame.width, height: frame.height };
      const window = new BrowserWindow({
        ...display.bounds,
        ...(mac ? { type: 'panel' } : {}),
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
        delivery,
        frame,
        frameSize,
        mode,
        source: { ...source, thumbnail: nativeImage.createEmpty() },
        display,
        saving: false,
      };
      window.setMenu(null);
      window.setAlwaysOnTop(true, 'screen-saver');
      if (process.platform === 'darwin')
        window.setVisibleOnAllWorkspaces(true, {
          visibleOnFullScreen: true,
          skipTransformProcessType: true,
        });
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      window.webContents.on('will-navigate', (event) => event.preventDefault());
      window.webContents.on('will-attach-webview', (event) => event.preventDefault());
      window.on('closed', () => {
        if (overlay?.window !== window) return;
        const recording = overlay.recording;
        clearTimeout(recording?.timer);
        recording?.windows?.close();
        if (recording) void recording.file.abort().catch(() => undefined);
        overlay = null;
        clearInterval(counter);
        if (!tray.isDestroyed()) refreshTray();
      });
      window.once('ready-to-show', () => {
        window.show();
        window.focus();
        if (!preferences.current.introduced) preferences.update({ introduced: true });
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
    const frame = active.frame;
    if (!frame) throw new Error('截图背景已读取。');
    active.frame = undefined;
    return {
      frame,
      recordingBufferBytes,
      mode: active.mode,
      isEnglish: english,
      systemAudio: audioSupported,
    };
  });
  ipcMain.handle('capture:screenshot', (event, value: unknown) => {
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
      clipboard.writeImage(image);
      active.window.close();
      void active.delivery
        .then(async (delivery) => {
          const file = await queue.create(delivery, 'image/png');
          try {
            await file.append(bytes);
            await file.finish();
          } catch (error) {
            await file.abort();
            throw error;
          }
        })
        .catch(() =>
          notify(
            message(
              '截图已复制，但无法保存到本机队列。',
              'Screenshot copied, but it could not be saved locally.',
            ),
          ),
        );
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
    async (event, mime: unknown, systemAudio: unknown, microphone: unknown, crop: unknown) => {
      const active = isTrusted(event);
      const frame = active.frameSize;
      const region = readRecordingRegion(crop, frame);
      if (
        active.saving ||
        active.recording ||
        !region ||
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
        const file = await queue.create(await active.delivery, 'video/mp4');
        if (overlay !== active) {
          await file.abort();
          return;
        }
        active.recording = {
          file,
          systemAudio,
          microphone,
          granted: false,
          region: toDisplayRegion(region, active.display.bounds, frame),
        };
      } finally {
        active.saving = false;
      }
    },
  );
  ipcMain.handle('capture:hide-recording', async (event) => {
    const active = isTrusted(event);
    const recording = active.recording;
    if (!recording?.granted || recording.visibleSince) throw new Error('录屏尚未就绪。');
    const windows = await prepareRecordingWindows(
      active.display,
      recording.region,
      localSession,
      english,
      () => stopRecording(active),
    ).catch(() => undefined);
    if (overlay !== active || active.recording !== recording) {
      windows?.close();
      throw new Error('录屏已结束。');
    }
    recording.windows = windows;
    active.window.hide();
    recording.visibleSince = Date.now();
    recording.windows?.show();
    recording.timer = setTimeout(() => {
      if (!active.window.isDestroyed()) stopRecording(active);
    }, CAMERA_MAX_VIDEO_DURATION_MS);
    refreshTray();
    counter = setInterval(updateTrayClock, 1000);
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
  ipcMain.handle('capture:finish-recording', async (event, slowDisk: unknown) => {
    const active = isTrusted(event);
    const recording = active.recording;
    if (!recording?.visibleSince || active.saving || typeof slowDisk !== 'boolean')
      throw new Error('录屏尚未完成。');
    active.saving = true;
    try {
      await recording.file.finish();
      clearTimeout(recording.timer);
      recording.windows?.close();
      notify(
        slowDisk
          ? message(
              '磁盘写入跟不上录屏，已提前结束并保存。',
              'Disk writing fell behind. The recording so far was saved.',
            )
          : message(
              '录屏已保存，稍后可在「临时」查看。',
              'Recording saved. Look for it in Temporary.',
            ),
      );
      active.recording = undefined;
      active.window.close();
      if (quitAfterRecording) app.quit();
    } finally {
      active.saving = false;
    }
  });
  ipcMain.handle('capture:abort-recording', async (event) => {
    const active = isTrusted(event);
    if (!active.recording || active.saving) return;
    clearTimeout(active.recording.timer);
    active.recording.windows?.close();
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
    if (quitAfterRecording) app.quit();
  });
  return {
    ownsActivation: () => opening || overlay !== null || !!localWindow,
    handleLocalMedia,
    captureDrag,
    offlineOrigin: localSessionBinding.offlineOrigin.bind(localSessionBinding),
    galleryLoaded: () => {
      queue.kick();
      void credentials().catch(() => null);
    },
  };
}

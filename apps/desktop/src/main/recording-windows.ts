import { BrowserWindow, screen, type Display, type Session } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Region } from '../shared/capture-pixels';
import { recordingControls, recordingOutlineGap } from './recording-layout';

export interface RecordingWindows {
  show(): void;
  stopping(): void;
  close(): void;
}

export async function prepareRecordingWindows(
  display: Display,
  crop: Region,
  browserSession: Session,
  english: boolean,
  stop: () => void,
): Promise<RecordingWindows> {
  const page = path.join(__dirname, 'capture', 'recording-status.html');
  const trustedPage = pathToFileURL(page).href;
  const windows: BrowserWindow[] = [];
  function create(bounds: Region, interactive: boolean) {
    const window = new BrowserWindow({
      ...bounds,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      show: false,
      frame: false,
      transparent: true,
      focusable: interactive,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      hasShadow: false,
      enableLargerThanScreen: true,
      webPreferences: {
        session: browserSession,
        ...(interactive ? { preload: path.join(__dirname, 'recording-status-preload.cjs') } : {}),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        devTools: false,
      },
    });
    windows.push(window);
    window.setMenu(null);
    window.setAlwaysOnTop(true, 'screen-saver');
    if (process.platform === 'darwin') {
      window.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
    }
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.on('will-attach-webview', (event) => event.preventDefault());
    return window;
  }

  const bounds = display.bounds;
  const locals = {
    left: Math.max(0, crop.x - bounds.x - recordingOutlineGap),
    top: Math.max(0, crop.y - bounds.y - recordingOutlineGap),
    right: Math.max(0, bounds.x + bounds.width - crop.x - crop.width - recordingOutlineGap),
    bottom: Math.max(0, bounds.y + bounds.height - crop.y - crop.height - recordingOutlineGap),
  };
  const controls = recordingControls(crop, [
    display.workArea,
    ...screen
      .getAllDisplays()
      .filter((item) => item.id !== display.id)
      .map((item) => item.workArea),
  ]);

  const loads: Promise<void>[] = [];
  let control: BrowserWindow | undefined;
  try {
    if (Object.values(locals).some((value) => value > 0)) {
      const outline = create(bounds, false);
      outline.setIgnoreMouseEvents(true);
      loads.push(
        outline.loadFile(page, {
          query: {
            mode: 'outline',
            ...Object.fromEntries(
              Object.entries(locals).map(([key, value]) => [key, String(value)]),
            ),
            edges: [
              ['top', crop.y - bounds.y],
              ['right', bounds.x + bounds.width - crop.x - crop.width],
              ['bottom', bounds.y + bounds.height - crop.y - crop.height],
              ['left', crop.x - bounds.x],
            ]
              .filter(([, width]) => Number(width) >= recordingOutlineGap)
              .map(([edge]) => edge)
              .join(','),
          },
        }),
      );
    }
    if (controls) {
      control = create(controls, true);
      control.webContents.ipc.on('recording-status:stop', (event) => {
        const frame = event.senderFrame;
        if (frame === control?.webContents.mainFrame && frame?.url.split('?')[0] === trustedPage)
          stop();
      });
      loads.push(
        control.loadFile(page, { query: { mode: 'controls', lang: english ? 'en' : 'zh' } }),
      );
    }
    await Promise.all(loads);
  } catch (error) {
    for (const window of windows) if (!window.isDestroyed()) window.destroy();
    throw error;
  }

  return {
    show() {
      for (const window of windows) if (!window.isDestroyed()) window.showInactive();
      control?.webContents.send('recording-status:start');
    },
    stopping() {
      control?.webContents.send('recording-status:stopping');
    },
    close() {
      for (const window of windows) if (!window.isDestroyed()) window.destroy();
    },
  };
}

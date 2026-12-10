import { contextBridge, ipcRenderer } from 'electron';
import type { CaptureBridge } from '../shared/capture-bridge';

const bridge: CaptureBridge = {
  preview: () => ipcRenderer.invoke('capture:preview'),
  screenshot: (bytes) => ipcRenderer.invoke('capture:screenshot', bytes),
  startRecording: (mimeType, audio, microphone) =>
    ipcRenderer.invoke('capture:start-recording', mimeType, audio, microphone),
  hideRecording: () => ipcRenderer.invoke('capture:hide-recording'),
  recordChunk: (bytes) => ipcRenderer.invoke('capture:record-chunk', bytes),
  abortRecording: () => ipcRenderer.invoke('capture:abort-recording'),
  finishRecording: () => ipcRenderer.invoke('capture:finish-recording'),
  cancel: () => ipcRenderer.invoke('capture:cancel'),
  onStop: (callback) => ipcRenderer.on('capture:stop', () => callback()),
};
contextBridge.exposeInMainWorld('desktopCapture', bridge);

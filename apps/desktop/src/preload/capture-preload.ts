import { contextBridge, ipcRenderer } from 'electron';
import type { CaptureBridge } from '../shared/capture-bridge';

const bridge: CaptureBridge = {
  preview: () => ipcRenderer.invoke('capture:preview'),
  screenshot: (bytes) => ipcRenderer.invoke('capture:screenshot', bytes),
  startRecording: (mimeType, audio, microphone, region) =>
    ipcRenderer.invoke('capture:start-recording', mimeType, audio, microphone, region),
  hideRecording: () => ipcRenderer.invoke('capture:hide-recording'),
  recordChunk: (bytes) => ipcRenderer.invoke('capture:record-chunk', bytes),
  abortRecording: () => ipcRenderer.invoke('capture:abort-recording'),
  finishRecording: (slowDisk) => ipcRenderer.invoke('capture:finish-recording', slowDisk),
  cancel: () => ipcRenderer.invoke('capture:cancel'),
  onStop: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('capture:stop', listener);
    return () => ipcRenderer.removeListener('capture:stop', listener);
  },
};
contextBridge.exposeInMainWorld('desktopCapture', bridge);

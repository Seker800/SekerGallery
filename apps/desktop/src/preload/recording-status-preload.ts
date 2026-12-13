import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('recordingStatus', {
  stop: () => ipcRenderer.send('recording-status:stop'),
  onStart: (listener: () => void) => ipcRenderer.once('recording-status:start', () => listener()),
  onStopping: (listener: () => void) =>
    ipcRenderer.once('recording-status:stopping', () => listener()),
});

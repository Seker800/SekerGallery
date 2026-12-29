import type { Region } from './capture-pixels';

export type CaptureMode = 'screenshot' | 'recording';
export type CaptureFrame = Pick<Region, 'width' | 'height'> &
  ({ format: 'png'; bytes: Uint8Array<ArrayBuffer> } | { format: 'bgra'; bytes: Uint8Array });
export interface CapturePreview {
  frame: CaptureFrame;
  mode: CaptureMode;
  isEnglish: boolean;
  systemAudio: boolean;
  recordingBufferBytes: number;
}
export interface CaptureBridge {
  preview(): Promise<CapturePreview>;
  screenshot(bytes: ArrayBuffer): Promise<void>;
  startRecording(
    mimeType: string,
    audio: boolean,
    microphone: boolean,
    region: Region,
  ): Promise<void>;
  hideRecording(): Promise<void>;
  recordChunk(bytes: ArrayBuffer): Promise<void>;
  abortRecording(): Promise<void>;
  finishRecording(slowDisk: boolean): Promise<void>;
  cancel(): Promise<void>;
  onStop(callback: () => void): () => void;
}

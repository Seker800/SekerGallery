export type CaptureMode = 'screenshot' | 'recording';
export interface CapturePreview {
  image: Uint8Array;
  mode: CaptureMode;
  isEnglish: boolean;
  systemAudio: boolean;
}
export interface CaptureBridge {
  preview(): Promise<CapturePreview>;
  screenshot(bytes: ArrayBuffer): Promise<void>;
  startRecording(mimeType: string, audio: boolean, microphone: boolean): Promise<void>;
  hideRecording(): Promise<void>;
  recordChunk(bytes: ArrayBuffer): Promise<void>;
  abortRecording(): Promise<void>;
  finishRecording(): Promise<void>;
  cancel(): Promise<void>;
  onStop(callback: () => void): void;
}

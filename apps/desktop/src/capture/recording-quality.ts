const recordingPresets = {
  original: { fps: 60, bitsPerPixel: 0.2 },
  high: { fps: 60, bitsPerPixel: 0.105 },
  compact: { fps: 30, bitsPerPixel: 0.065 },
};
export type RecordingQuality = keyof typeof recordingPresets;

export function recordingQuality(value: string): RecordingQuality {
  return value === 'compact' || value === 'original' ? value : 'high';
}

// Use the encoded area, not the monitor size. The constant keeps tiny selections
// legible and the pixel term scales with both motion and resolution.
export function recordingSettings(
  quality: RecordingQuality,
  width: number,
  height: number,
  sourceFps?: number,
) {
  const { fps, bitsPerPixel } = recordingPresets[quality];
  const frameRate = sourceFps && sourceFps > 0 ? Math.min(sourceFps, fps) : fps;
  const videoBitsPerSecond = Math.round(500_000 + width * height * frameRate * bitsPerPixel);
  return { frameRate, videoBitsPerSecond };
}

// MediaRecorder chooses the encoder. Prefer a profile with an accelerator for
// this output size, but retain the best supported software path on older devices.
export async function recordingMimeType(
  audio: boolean,
  supported: (mime: string) => boolean,
  accelerated: (codec: string) => Promise<boolean>,
) {
  let fallback: string | undefined;
  for (const codec of ['avc1.640034', 'avc1.4d0034', 'avc1.42001f']) {
    const mime = 'video/mp4;codecs=' + codec + (audio ? ',mp4a.40.2' : '');
    if (!supported(mime)) continue;
    fallback ??= mime;
    if (await accelerated(codec).catch(() => false)) return mime;
  }
  return fallback ?? (supported('video/mp4') ? 'video/mp4' : undefined);
}

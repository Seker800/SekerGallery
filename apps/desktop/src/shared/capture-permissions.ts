export function permitsCapturePermission(
  active: { granted: boolean; microphone: boolean },
  permission: string,
  mediaTypes: readonly string[],
): boolean {
  if (permission === 'display-capture') return !active.granted;
  if (permission !== 'media') return false;
  // Electron 43 requests "media" with no device types for display capture.
  if (!mediaTypes.length) return !active.granted;
  return active.microphone && mediaTypes.every((type) => type === 'audio');
}

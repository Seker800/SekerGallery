export const screenshotKeys = ['A', 'S', 'D', 'F6', 'F7', 'F8', 'F9'] as const;
export type ScreenshotKey = (typeof screenshotKeys)[number];

export function screenshotAccelerators(platform: NodeJS.Platform, key: ScreenshotKey) {
  return [`Control+Alt+${key}`, ...(platform === 'darwin' ? [`Command+Alt+${key}`] : [])];
}

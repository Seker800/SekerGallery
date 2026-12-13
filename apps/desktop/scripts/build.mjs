import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
await rm('dist/drag-icon.png', { force: true });

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  sourcemap: true,
  external: ['electron'],
  logLevel: 'info',
};

await Promise.all([
  build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs' }),
  build({ ...common, entryPoints: ['src/preload/preload.ts'], outfile: 'dist/preload.cjs' }),
  build({ ...common, entryPoints: ['src/utility/entry.ts'], outfile: 'dist/utility.cjs' }),
  build({
    ...common,
    entryPoints: ['src/preload/capture-preload.ts'],
    outfile: 'dist/capture-preload.cjs',
  }),
  build({
    ...common,
    entryPoints: ['src/preload/recording-status-preload.ts'],
    outfile: 'dist/recording-status-preload.cjs',
  }),
  build({
    ...common,
    platform: 'browser',
    format: 'iife',
    target: 'chrome120',
    entryPoints: ['src/capture/capture.ts', 'src/capture/recording-status.ts'],
    outdir: 'dist/capture',
  }),
]);

await cp('src/connection-page', 'dist/connection-page', { recursive: true });
await cp('../web/src/assets/seker-gallery-logo.svg', 'dist/connection-page/seker-gallery-logo.svg');

await cp('src/capture/index.html', 'dist/capture/index.html');
await cp('src/capture/capture.css', 'dist/capture/capture.css');
await cp('src/capture/recording-status.html', 'dist/capture/recording-status.html');
await cp('src/capture/recording-status.css', 'dist/capture/recording-status.css');
await cp('build/icon.png', 'dist/capture-tray.png');

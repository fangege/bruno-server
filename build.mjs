import { build } from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';

await mkdir('build', { recursive: true });
// Only QuickJS evaluates this bundle. Never execute user code in the host worker.
// Chai emits initialization events for plugins. QuickJS has no DOM or plugins.
const guest = await build({
  banner: {
    js: 'globalThis.EventTarget=class {dispatchEvent(){return true}};globalThis.Event=class {constructor(type){this.type=type}};',
  },
  entryPoints: ['web/guest.js'],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
});
await build({
  entryPoints: ['web/script-worker.ts'],
  bundle: true,
  minify: true,
  format: 'esm',
  outfile: 'build/script-worker.js',
  define: { GUEST: JSON.stringify(guest.outputFiles[0].text) },
});
await build({
  entryPoints: ['web/node-worker.ts'],
  bundle: true,
  platform: 'node',
  packages: 'external',
  format: 'esm',
  outfile: 'build/node-worker.mjs',
  define: { GUEST: JSON.stringify(guest.outputFiles[0].text) },
});
await copyFile(
  new URL(import.meta.resolve('@jitl/quickjs-wasmfile-release-sync/wasm')),
  'build/quickjs.wasm',
);
await build({
  entryPoints: ['web/app.tsx'],
  bundle: true,
  minify: true,
  outdir: 'build',
  loader: { '.js': 'jsx', '.woff2': 'file', '.woff': 'file' },
  jsx: 'automatic',
});
for (const [from, to] of [
  ['web/index.html', 'index.html'],
  ['web/vendor/bruno/license.md', 'bruno-license.txt'],
  ['web/vendor/bruno/logo-transparent.png', 'logo.png'],
  ['web/vendor/bruno/favicon.ico', 'favicon.ico'],
])
  await copyFile(from, 'build/' + to);

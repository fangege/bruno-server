import { build } from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';

await mkdir('build', { recursive: true });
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

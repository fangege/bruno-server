import { mkdir, readdir, readFile, writeFile, lstat } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { parse } from 'yaml';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { validatePaths, decodeSnapshot } from './opencollection.ts';

const [action, a, b, flag, ...extra] = process.argv.slice(2);
if (
  !a ||
  !b ||
  extra.length ||
  !(
    (action === 'export' && /^[1-9]\d*$/.test(a) && flag === undefined) ||
    (action === 'import' && [undefined, '--apply'].includes(flag))
  )
)
  throw Error('node bruno-files.mjs export <workspaceId> <new-dir> | import <dir> <new-name> [--apply]');
const { BRUNO_MCP_URL, BRUNO_MCP_TOKEN } = process.env;
if (!BRUNO_MCP_URL) throw Error('请设置 BRUNO_MCP_URL');
const client = new Client({ name: 'bruno-web-files', version: '1' });
const root = resolve(action === 'export' ? b : a);

async function call(name, args) {
  const reply = await client.callTool({ name, arguments: args });
  const text = reply.content[0].text;
  if (reply.isError) throw Error(text);
  return JSON.parse(text);
}

async function download() {
  const bundle = await call('bruno_export_workspace', { workspaceId: Number(a), format: 'opencollection' });
  if (bundle.format !== 'bruno-opencollection-v1' || bundle.workspaceId !== Number(a))
    throw Error('服务未返回原生文件包');
  validatePaths(bundle.files);
  await mkdir(root, { mode: 0o700 });
  for (const { path, content } of bundle.files) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, content, { flag: 'wx', mode: 0o600 });
  }
  console.log(
    JSON.stringify({
      root,
      files: bundle.files.length,
      collections: bundle.files
        .filter((f) => f.path.endsWith('/opencollection.yml'))
        .map((f) => dirname(f.path)),
    }),
  );
}
async function upload() {
  const files = [];
  if (!(await lstat(root)).isDirectory()) throw Error('必须指定真实工作区目录');
  async function walk(prefix) {
    for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (entry.isSymbolicLink()) throw Error('不允许符号链接 ' + path);
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      if (entry.isDirectory()) {
        await walk(path + '/');
        continue;
      }
      if (!entry.isFile() || !/\.(js|yml)$/.test(path)) continue;
      files.push({ path, content: await readFile(join(root, path), 'utf8') });
    }
  }
  await walk('');
  const meta = files.find((f) => f.path === 'workspace.yml');
  if (!meta) throw Error('目录缺少 workspace.yml');
  const workspaceId = parse(meta.content, { maxAliasCount: 0 })['x-web']?.workspaceId;
  const snapshot = { format: 'bruno-opencollection-v1', workspaceId, files };
  decodeSnapshot(snapshot);
  const result = await call('bruno_import_workspace', {
    snapshot,
    newWorkspaceName: b,
    dryRun: flag !== '--apply',
  });
  console.log(JSON.stringify(result));
}
try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL(BRUNO_MCP_URL), {
      requestInit: {
        redirect: 'error',
        headers: BRUNO_MCP_TOKEN ? { Authorization: 'Bearer ' + BRUNO_MCP_TOKEN } : {},
      },
    }),
  );
  if (action === 'export') await download();
  else await upload();
} finally {
  await client.close();
}

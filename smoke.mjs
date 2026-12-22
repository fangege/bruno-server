import { testMcp } from './mcp-test.mjs';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
const executablePath =
  process.env.BROWSER_PATH ||
  [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].find(existsSync);
const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 800 } });
page.setDefaultTimeout(4500);
page.on('pageerror', (e) => console.error(e.message));
const mock = http
  .createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    res.end(
      JSON.stringify({
        path: req.url,
        method: req.method,
        auth: req.headers.authorization,
        body: req.headers['content-type']?.startsWith('application/json') ? JSON.parse(body) : body,
      }),
    );
  })
  .listen(0, '127.0.0.1');
await once(mock, 'listening');
const target = 'http://127.0.0.1:' + mock.address().port;
const root = 'http://127.0.0.1:3197';
const server = spawn(process.execPath, ['--env-file=.env.local', 'server.ts'], {
  env: { ...process.env, PORT: '3197', ALLOWED_ORIGINS: target },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const name = 'test-' + randomUUID();
const title = (s) => page.getByTitle(s, { exact: true });
const input = (s) => page.getByPlaceholder(s, { exact: true });
const button = (s) => page.getByRole('button', { name: s, exact: true });
const create = async (s) => {
  await input('名称').fill(s);
  await button('创建').click();
  await page.locator('dialog').waitFor({ state: 'detached' });
};
const tree = async () => await (await fetch(root + '/api/tree')).json();
let ready = false;
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('server failed');
    }),
  ]);
  ready = true;
  await page.goto(root);
  await title('新建集合').click();
  await create(name);
  const row = title(name).locator('..');
  await row.hover();
  await row.getByTitle('新建文件夹').click();
  const folder = 'folder-' + randomUUID();
  await create(folder);
  await title(folder).hover();
  await title(folder).locator('..').getByTitle('新建请求').click();
  await create('Create order');
  await page.getByLabel('环境', { exact: true }).selectOption('new');
  await input('Name').last().fill('baseUrl');
  await page.locator('dialog').getByPlaceholder('Value').first().fill(target);
  await create('Local');
  await page.getByLabel('Method', { exact: true }).selectOption('POST');
  const address = input('Enter URL or {{baseUrl}}/path');
  await address.fill('{{baseU');
  await page.locator('.suggest button').first().waitFor();
  await address.press('Enter');
  assert.equal(await address.inputValue(), '{{baseUrl}}');
  await address.fill('{{baseUrl}}/orders');
  assert.equal(await address.getAttribute('title'), target + '/orders');
  await input('Name').fill('q');
  await input('Value').first().fill('search');
  await page.locator('.nav button').filter({ hasText: 'Auth' }).click();
  await input('{{token}}').fill('demo');
  await button('Body').click();
  await page.getByLabel('Body format').selectOption('json');
  await input('Request body').fill('{"id":17}');
  await title('保存 Ctrl+S').click();
  await page.getByText('请求已保存').waitFor();
  await page.reload();
  await title('发送 Ctrl+Enter').click();
  await page.locator('pre').waitFor();
  assert.deepEqual(JSON.parse(await page.locator('pre').innerText()), {
    path: '/orders?q=search',
    method: 'POST',
    auth: 'Bearer demo',
    body: { id: 17 },
  });
  await title('历史记录').click();
  await page.locator('.record').first().waitFor();
  assert.match(await page.locator('.record').first().innerText(), /Create order/);
  await title('返回集合').click();
  await button('全局变量').click();
  await page.locator('dialog').getByText('取消').click();
  await page.locator('.nav button').filter({ hasText: 'Auth' }).click();
  await page.getByLabel('认证方式').selectOption('basic');
  await input('Username').fill('demo');
  await input('Password').fill('abc');
  await page.locator('.nav button').filter({ hasText: 'Body' }).click();
  await page.getByLabel('Body format').selectOption('form');
  await input('Name').fill('label');
  await input('Value').first().fill('a b');
  await title('发送 Ctrl+Enter').click();
  await page.locator('pre').filter({ hasText: 'label=a+b' }).waitFor();
  assert.equal(JSON.parse(await page.locator('pre').innerText()).auth, 'Basic ZGVtbzphYmM=');
  const editRequest = async (label) => {
    const node = title(folder).locator('../..').getByTitle(label, { exact: true });
    await node.hover();
    await node.locator('..').getByTitle('编辑或删除').click();
  };
  await editRequest('Create order');
  await button('复制请求').click();
  const copied = 'copy-' + randomUUID();
  await create(copied);
  await editRequest(copied);
  const rootNode = (await tree()).find((n) => n.name === name);
  await page.getByLabel('保存位置').selectOption(String(rootNode.id));
  await button('保存').click();
  await page.locator('dialog').waitFor({ state: 'detached' });
  const nodes = await tree();
  const dup = nodes.find((n) => n.name === copied);
  assert.equal(dup.parent_id, rootNode.id);
  assert.equal(dup.data.auth, 'basic');
  assert.equal(dup.data.form[0].value, 'a b');
  console.log('PASS: autocomplete, preview, basic auth, form, duplicate and move');
  const item = nodes.find((n) => n.parent_id === nodes.find((n) => n.name === folder).id);
  const request = async (path, body, method = 'POST') =>
    fetch(root + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  assert.equal((await request('nodes/' + item.id, { ...item, version: 1 }, 'PUT')).status, 409);
  assert.equal(
    (
      await request('send', {
        requestId: item.id,
        environmentId: null,
        data: { ...item.data, url: 'http://127.0.0.1:3197' },
      })
    ).status,
    400,
  );
  await testMcp(rootNode, target, tree);
  console.log('PASS: browser create, save, reload, execute, history, conflict, private target');
} catch (e) {
  console.error('Browser test failed');
  throw e;
} finally {
  try {
    if (ready) {
      const n = (await tree()).find((n) => n.name === name && n.kind === 'collection');
      if (n) {
        const r = await fetch(root + '/api/nodes/' + n.id, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ version: n.version }),
        });
        assert.ok(r.ok);
        assert.ok(!(await tree()).some((v) => v.id === n.id));
        console.log('Cleaned up temporary collection');
      }
    }
  } finally {
    server.kill();
    mock.close();
    await browser.close();
  }
}

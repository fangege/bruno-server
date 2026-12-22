import { testExamples } from './example-test.mjs';
import { testModules } from './module-test.mjs';
import { testMenu } from './menu-test.mjs';
import { testScripts } from './script-test.mjs';
import { testDrafts } from './draft-test.mjs';
import { empty } from './model.ts';
import { testMcp, testRemoteMcp, testWorkspaces } from './mcp-test.mjs';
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
const binary = Buffer.from([0, 1, 2, 255, 128, 100]);
let received;
const importedName = 'collection-' + randomUUID();
const mock = http
  .createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    received = { file: raw.includes(binary), cookie: req.headers.cookie, secret: req.headers['x-demo'] };
    const body = raw.toString();
    res.setHeader('Set-Cookie', 'bruno_smoke=test; Path=/; HttpOnly');
    res.end(
      JSON.stringify({
        ...(req.url === '/changed' ? { code: 0 } : {}),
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
const startServer = (port) =>
  spawn(process.execPath, ['--env-file-if-exists=.env.local', 'server.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      BRUNO_WEB_ORIGIN: '',
      BRUNO_WEB_PASSWORD: '',
      ALLOWED_ORIGINS: target,
      BRUNO_MCP_HOST: '127.0.0.1',
      BRUNO_MCP_DEBUG: '0',
      BRUNO_MCP_WRITE: '1',
      BRUNO_MCP_TOKEN: '',
      BRUNO_MCP_RUN: '',
      BRUNO_MCP_ALLOWED_ORIGINS: 'https://agent.example.org',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
const server = startServer(3197);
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
  const folderButton = title(folder);
  const guide = () => folderButton.evaluate((el) =>
    getComputedStyle(el.closest('.treeEntry'), '::after').width,
  );
  assert.equal(await guide(), '1px');
  assert.equal(await title(name).locator('.treeCollection').count(), 1);
  assert.equal(await folderButton.locator('.treeFolder').count(), 1);
  const openIcon = await folderButton.locator('.treeFolder path').first().getAttribute('d');
  await folderButton.click();
  assert.equal(await folderButton.getAttribute('aria-expanded'), 'false');
  assert.notEqual(await folderButton.locator('.treeFolder path').first().getAttribute('d'), openIcon);
  assert.equal(await page.locator('aside').getByTitle('Create order', { exact: true }).count(), 0);
  await folderButton.click();
  assert.equal(await folderButton.getAttribute('aria-expanded'), 'true');
  await page.locator('aside').getByTitle('Create order', { exact: true }).waitFor();
  if (process.env.BRUNO_LAYOUT_TEST === '1')
    await page.locator('aside').screenshot({ path: 'node_modules/tree-check.png' });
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
  const resolved = page.locator('.address mark.resolved');
  await resolved.waitFor();
  await address.fill('http://{{baseUrl}}/v2/{{unknown}}');
  assert.equal(await resolved.innerText(), '{{baseUrl}}');
  assert.equal(await page.locator('.address mark.unresolved').innerText(), '{{unknown}}');
  await page.getByLabel('环境', { exact: true }).selectOption('0');
  await page.locator('.address mark.unresolved').nth(1).waitFor();
  await page.getByLabel('环境', { exact: true }).selectOption({ label: 'Local' });
  await resolved.waitFor();
  if (process.env.BRUNO_LAYOUT_TEST === '1')
    await page.locator('.requestBar').screenshot({ path: 'node_modules/variable-check.png' });
  await address.fill('http://{{baseUrl}}/' + 'x'.repeat(250) + '/{{baseUrl}}');
  await address.press('End');
  await page.waitForFunction(
    () => {
      const field = document.querySelector('.address input');
      const mirror = document.querySelector('.address .variableMirror');
      return field.scrollLeft > 0 && Math.abs(field.scrollLeft - mirror.scrollLeft) <= 1;
    },
    undefined,
    { timeout: 3000 },
  );
  await address.fill('{{baseUrl}}/orders');
  assert.equal(await address.getAttribute('title'), target + '/orders');
  async function checkVariableDialog(token, expected = 'baseUrl') {
    const box = await token.boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    const dialog = page.locator('dialog[open]');
    await dialog.getByText('环境 · Local', { exact: true }).waitFor({ timeout: 3000 });
    assert.equal(await dialog.locator('h3').innerText(), '{{' + expected + '}}');
    assert.equal(await dialog.locator('input').count(), 1);
    assert.equal(await dialog.locator('.varPairs').count(), 0);
    assert.equal(await dialog.locator('[data-var-value]:focus').inputValue(), expected === 'baseUrl' ? target : '');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  }
  await checkVariableDialog(resolved);
  async function checkPair() {
    for (const [index, placeholder] of ['Name', 'Value'].entries()) {
      const field = input(placeholder).first();
      await field.fill('{{baseU');
      await page.locator('.suggest button').first().waitFor();
      await field.press(index ? 'Tab' : 'Enter');
      assert.equal(await field.inputValue(), '{{baseUrl}}');
    }
    assert.equal(await page.locator('.pairs mark.resolved').count(), 2);
    await checkVariableDialog(page.locator('.pairs mark.resolved').last());
    await input('Value').first().fill('{{doesNotExist}}');
    await page.locator('.pairs mark.unresolved').waitFor();
    await checkVariableDialog(page.locator('.pairs mark.unresolved'), 'doesNotExist');
    await title('删除行').first().click();
  }
  const tab = (name) => page.locator('section').first().locator('.nav button').filter({ hasText: name });
  await checkPair();
  await tab('Headers').click();
  await checkPair();
  const headerValue = input('Value').first();
  await headerValue.fill('Bearer {{GyUid}}');
  const uid = page.locator('.pairs mark.unresolved');
  const point = await uid.boundingBox();
  await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2);
  const envDialog = page.locator('dialog[open]');
  await envDialog.locator('[data-var-value]:focus').fill('demo-user');
  await envDialog.getByRole('button', { name: '保存', exact: true }).click();
  await envDialog.waitFor({ state: 'detached' });
  assert.equal(await headerValue.inputValue(), 'Bearer {{GyUid}}');
  assert.equal(await headerValue.getAttribute('title'), 'Bearer demo-user');
  await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2);
  assert.equal(await envDialog.getByLabel('变量值').inputValue(), 'demo-user');
  await envDialog.getByLabel('变量值').fill('changed-user');
  await envDialog.getByLabel('变量值').press('Enter');
  await envDialog.waitFor({ state: 'detached' });
  assert.equal(await headerValue.getAttribute('title'), 'Bearer changed-user');
  assert.equal(await address.getAttribute('title'), target + '/orders');
  await title('删除行').first().click();
  await tab('Vars').click();
  await input('Name').first().fill('baseUrl');
  await input('Value').first().fill('request-override');
  await tab('Headers').click();
  const urlToken = await resolved.boundingBox();
  await page.mouse.click(urlToken.x + urlToken.width / 2, urlToken.y + urlToken.height / 2);
  assert.equal(await page.locator('.inside [data-var-value]:focus').inputValue(), 'request-override');
  await title('删除行').first().click();
  console.log('PASS: double-click environment variable, save, refresh preview and resolve request override');
  await tab('Body').click();
  const format = page.getByLabel('Body format');
  for (const mode of ['form', 'multipart']) {
    await format.selectOption(mode);
    await checkPair();
  }
  const bodyEditor = page.locator('.inside .cm-content');
  for (const mode of ['text', 'json']) {
    await format.selectOption(mode);
    await bodyEditor.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText(mode === 'text' ? 'Hello ' : '{"url":""}');
    if (mode === 'json') {
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
    }
    await page.keyboard.type('{{baseU');
    await page.locator('.cm-tooltip-autocomplete').getByText('baseUrl').first().waitFor();
    await page.keyboard.press(mode === 'text' ? 'Tab' : 'Enter');
    await bodyEditor.locator('.cm-variableToken.resolved').waitFor();
    assert.equal(
      await bodyEditor.innerText(),
      mode === 'text' ? 'Hello {{baseUrl}}' : '{"url":"{{baseUrl}}"}',
    );
    await page.getByLabel('环境', { exact: true }).selectOption('0');
    await bodyEditor.locator('.cm-variableToken.unresolved').waitFor();
    await page.getByLabel('环境', { exact: true }).selectOption({ label: 'Local' });
    await bodyEditor.locator('.cm-variableToken.resolved').waitFor();
    await checkVariableDialog(bodyEditor.locator('.cm-variableToken.resolved').first());
    if (process.env.BRUNO_LAYOUT_TEST === '1')
      await page.locator('.inside').screenshot({ path: 'node_modules/body-' + mode + '.png' });
  }
  await bodyEditor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await format.selectOption('none');
  await tab('Params').click();
  console.log(
    'PASS: template highlighting and completion in Params, Headers, form, multipart, text and JSON',
  );
  await input('Name').fill('q');
  await input('Value').first().fill('search');
  await page.locator('.nav button').filter({ hasText: 'Auth' }).click();
  await input('{{token}}').fill('demo');
  await button('Body').click();
  await page.getByLabel('Body format').selectOption('json');
  await page.locator('.inside .cm-content').click();
  await page.keyboard.insertText('{"id":17}');
  await title('生成代码').click();
  const snippet = page.locator('.codeDialog code');
  const code = await snippet.innerText();
  if (process.env.BRUNO_LAYOUT_TEST === '1')
    await page.locator('.codeDialog').screenshot({ path: 'node_modules/code-view.png' });
  assert.ok(
    code.includes(target + '/orders?q=search') && code.includes('{"id":17}') && !code.includes('demo'),
  );
  await page.locator('.codeDialog .hljs-string').first().waitFor();
  await page.getByLabel('Interpolate Variables').uncheck();
  assert.ok((await snippet.innerText()).includes('{{baseUrl}}'));
  await button('httpie').click();
  assert.match(await snippet.innerText(), /^http /);
  await button('wget').click();
  assert.match(await snippet.innerText(), /^wget /);
  await page.getByLabel('代码语言').selectOption('JavaScript');
  assert.match(await snippet.innerText(), /await fetch/);
  await button('axios').click();
  assert.match(await snippet.innerText(), /await axios/);
  await page.getByLabel('代码语言').selectOption('Python');
  assert.match(await snippet.innerText(), /import requests/);
  const selector = page.getByLabel('代码语言');
  const langs = await selector.locator('option').allTextContents();
  assert.equal(langs.length, 20);
  let count = 0;
  for (const lang of langs) {
    await selector.selectOption(lang);
    for (const client of await page.locator('.codeOptions button').all()) {
      await client.click();
      const output = await snippet.textContent();
      assert.ok(
        output.includes('orders') && output.includes('{{baseUrl}}') && !output.includes('demo'),
        lang + ' ' + (await client.innerText()),
      );
      count++;
    }
  }
  assert.equal(count, 39);
  await selector.selectOption('Python');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await title('复制代码').click();
  await page.getByText('已复制', { exact: true }).waitFor();
  assert.equal(
    (await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n'),
    await snippet.innerText(),
  );
  await page.keyboard.press('Escape');
  await page.locator('.codeDialog').waitFor({ state: 'detached' });
  console.log(
    'PASS: Generate Code, draft, 20 targets / 39 clients, highlighting, variable toggle, copy and Escape',
  );
  await title('保存 Ctrl+S').click();
  await page.getByText('请求已保存').waitFor();
  await page.reload();
  assert.equal(await title('发送 Ctrl+Enter').innerText(), '发送');
  await button('发送').click();
  await page.locator('[aria-label="JSON response"]').waitFor();
  assert.deepEqual(JSON.parse(await page.locator('[aria-label="JSON response"]').innerText()), {
    path: '/orders?q=search',
    method: 'POST',
    auth: 'Bearer demo',
    body: { id: 17 },
  });
  if (process.env.BRUNO_LAYOUT_TEST === '1')
    await page.locator('article').screenshot({ path: 'node_modules/layout-check.png' });
  await page.locator('section').last().getByText('全部折叠').click();
  await page.locator('.cm-foldPlaceholder').waitFor();
  await page.locator('section').last().getByText('全部展开').click();
  await button('Cookies').click();
  await page
    .locator('dialog')
    .getByText(/bruno_smoke/)
    .waitFor();
  await page.locator('dialog').getByTitle('关闭').click();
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
  await page.locator('[aria-label="JSON response"]').filter({ hasText: 'label=a+b' }).waitFor();
  assert.equal(
    JSON.parse(await page.locator('[aria-label="JSON response"]').innerText()).auth,
    'Basic ZGVtbzphYmM=',
  );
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
  await page.reload();
  const sorting = page.waitForResponse((r) => r.url() === root + '/api/order', { timeout: 5500 });
  await title(copied).dragTo(title(folder));
  assert.equal((await sorting).status(), 200);
  const ordered = (await tree()).filter((n) => n.parent_id === rootNode.id && n.kind !== 'environment');
  assert.equal(ordered[0].name, copied);
  await title(copied).click();
  await page.locator('.nav button').filter({ hasText: 'Body' }).click();
  await page.getByLabel('Body format').selectOption('multipart');
  await page
    .getByLabel('上传文件')
    .setInputFiles({ name: 'demo.bin', mimeType: 'application/octet-stream', buffer: binary });
  await page.locator('.nav button').filter({ hasText: 'Vars' }).click();
  await input('Name').fill('sensitive');
  await input('Value').first().fill('test-private-value');
  await page.getByLabel('敏感变量').check();
  await page.locator('section').first().getByText('Headers').click();
  await input('Name').fill('X-Demo');
  await input('Value').first().fill('{{sensitive}}');
  await title('保存 Ctrl+S').click();
  await page.getByText('请求已保存').waitFor();
  const saved = (await tree()).find((n) => n.id === dup.id);
  assert.equal(saved.data.vars[0].stored, true);
  assert.equal(saved.data.vars[0].value, '');
  const sending = page.waitForResponse((r) => r.url() === root + '/api/send');
  await title('发送 Ctrl+Enter').click();
  assert.equal((await sending).status(), 200);
  assert.deepEqual(received, { file: true, cookie: 'bruno_smoke=test', secret: 'test-private-value' });
  assert.equal(await button('导出 cURL').count(), 0);
  await title('生成代码').click();
  assert.equal(await page.getByLabel('代码语言').inputValue(), 'Shell');
  assert.equal(await button('curl').getAttribute('aria-pressed'), 'true');
  assert.doesNotMatch(await snippet.innerText(), /test-private-value|bruno_smoke/);
  await page.getByLabel('Interpolate Variables').uncheck();
  await title('复制代码').click();
  await page.getByText('已复制', { exact: true }).waitFor();
  const command = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(command, /^curl /);
  assert.match(command, /{{sensitive}}/);
  assert.doesNotMatch(command, /test-private-value|bruno_smoke/);
  await page.locator('dialog').getByTitle('关闭').click();
  await button('导入 cURL').click();
  await page.locator('dialog textarea').fill("curl -X POST '" + target + "/items' -d '{}' ");
  await button('下一步').click();
  await create('curl-' + randomUUID());
  assert.equal(await address.inputValue(), target + '/items');
  await button('导入集合').click();
  await page
    .locator('dialog input[type=file]')
    .first()
    .setInputFiles({
      name: 'demo.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          info: { name: importedName },
          item: [{ name: 'imported', request: { method: 'GET', url: target } }],
        }),
      ),
    });
  await button('导入为新集合').click();
  await title(importedName).waitFor();
  console.log('PASS: folding, reordering, file bytes, cookies, secret masking and send, cURL and Postman');
  await testExamples(browser, root, rootNode, target);
  await testModules(browser, root, rootNode, target);
  await testMenu(browser, root, rootNode, target);
  await testScripts(browser, root, rootNode, target);
  await testDrafts(browser, root, rootNode, target);
  await testReplicas(dup.id);
  await testMcp(rootNode, target, tree);
  await testRemoteMcp(rootNode, root);
  await testWorkspaces(page, root, rootNode, target);
  console.log('PASS: browser create, save, reload, execute, history, conflict, private target');
} catch (e) {
  console.error('Browser test failed');
  throw e;
} finally {
  try {
    if (ready) {
      const session = await page.evaluate(() => sessionStorage.brunoSession).catch(() => null);
      if (session)
        await fetch(root + '/api/cookies', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session, action: 'clear' }),
        });
      for (const n of (await tree()).filter(
        (n) => [name, importedName].includes(n.name) && n.kind === 'collection',
      )) {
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

async function testReplicas(requestId) {
  const replica = 'http://127.0.0.1:3198';
  const session = randomUUID();
  async function post(host, path, body) {
    const r = await fetch(host + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session, ...body }),
    });
    assert.equal(r.status, 200, path);
    return r.json();
  }
  const send = (host) =>
    post(host, 'send', { requestId, environmentId: null, data: { ...empty, url: target + '/replicas' } });
  const list = (host) => post(host, 'cookies', { action: 'list' });
  async function withReplica(fn) {
    const child = startServer(3198);
    try {
      await Promise.race([
        once(child.stdout, 'data'),
        once(child, 'exit').then(() => {
          throw Error('replica failed');
        }),
      ]);
      await fn();
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        const closed = once(child, 'exit');
        child.kill();
        await closed;
      }
    }
  }
  try {
    await withReplica(async () => {
      await send(root);
      assert.equal(received.cookie, undefined);
      await send(replica);
      assert.equal(received.cookie, 'bruno_smoke=test');
      await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          post(i % 2 ? replica : root, 'cookies', {
            action: 'set',
            url: target,
            cookie: 's' + i + '=value; Path=/',
          }),
        ),
      );
      assert.equal((await list(root)).length, 7);
      assert.deepEqual(await post(replica, 'cookies', { action: 'list', session: randomUUID() }), []);
    });
    await withReplica(async () => {
      assert.equal((await list(replica)).length, 7);
      await send(replica);
      for (let i = 0; i < 6; i++) assert.ok(received.cookie.includes('s' + i + '=value'));
      await post(replica, 'cookies', { action: 'clear' });
      assert.deepEqual(await list(root), []);
    });
    console.log('PASS: cross-instance Set-Cookie, concurrent updates, session isolation, restart and clear');
  } finally {
    await post(root, 'cookies', { action: 'clear' });
  }
}

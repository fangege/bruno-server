import { empty } from './model.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
export async function testScripts(browser, root, parent, target) {
  const p = await browser.newPage();
  const create = async (path) => {
    const name = 'script-' + randomUUID();
    const r = await fetch(root + '/api/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'request',
        parent_id: parent.id,
        name,
        data: { ...empty, url: target + path },
      }),
    });
    assert.ok(r.ok);
    return name;
  };
  const envResponse = await fetch(root + '/api/nodes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: 'environment',
      parent_id: parent.id,
      name: 'env-' + randomUUID(),
      data: { ...empty, vars: [{ name: 'region', value: 'test', enabled: true }] },
    }),
  });
  assert.ok(envResponse.ok);
  const env = await envResponse.json();
  const first = await create('/{{path}}');
  const second = await create('/follow{{token}}');
  const button = (name) => p.getByRole('button', { name, exact: true });
  const open = (name) => p.getByTitle(name, { exact: true }).click();
  p.setDefaultTimeout(7500);
  p.on('dialog', (d) => d.accept());
  p.on('pageerror', (e) => console.log(e.message));
  const type = async (field, code) => {
    await p.getByLabel(field, { exact: true }).click();
    await p.keyboard.press('Control+a');
    await p.keyboard.insertText(code);
  };
  try {
    await p.goto(root);
    await open(first);
    await button('Script').click();
    await type('preRequest', 'bru.');
    await p.locator('.cm-tooltip-autocomplete').getByText('setVar', { exact: true }).waitFor();
    await p.keyboard.press('Escape');
    await type(
      'preRequest',
      `bru.setVar('path','changed');req.setHeader('Authorization','demo');console.log('started')`,
    );
    await button('Post Response').click();
    await type('postResponse', "bru.setVar('token',res.getBody().path)");
    await button('Tests').click();
    await type(
      'tests',
      `test('sandbox',()=>{expect(typeof process).to.equal('undefined');expect(typeof fetch).to.equal('undefined');expect(res.getBody().auth).to.equal('demo');expect(bru.getVar('token')).to.equal('/changed')});test('intentional failure',()=>expect(res.getStatus()).to.equal(404))`,
    );
    await p.getByTitle('保存 Ctrl+S').click();
    await p.getByText('请求已保存', { exact: true }).waitFor();
    await p.reload();
    await button('发送').click();
    await p.getByRole('button', { name: /测试结果/ }).click();
    await p.locator('.scriptReport').getByText('通过', { exact: true }).waitFor();
    assert.match(await p.locator('.scriptReport').innerText(), /intentional failure/);
    assert.match(await p.locator('.scriptReport').innerText(), /started/);
    await open(second);
    await button('发送').click();
    await p.getByText('"/follow/changed"', { exact: true }).waitFor();
    const environment = p.getByRole('combobox', { name: '环境', exact: true });
    await environment.selectOption(String(env.id));
    await button('发送').click();
    await p.getByText(/变量未定义.*token/).waitFor();
    await environment.selectOption('0');
    await button('Vars').click();
    await button('清空运行时变量').click();
    await button('发送').click();
    await p.getByText(/变量未定义.*token/).waitFor();
    await button('Script').click();
    await environment.selectOption(String(env.id));
    await type('preRequest', "bru.setVar('token',bru.getEnvVar('region'))");
    await button('Post Response').click();
    await type('postResponse', "throw Error('post-failure')");
    await button('发送').click();
    await p.getByText('"/followtest"', { exact: true }).waitFor();
    await p.getByRole('button', { name: /测试结果/ }).click();
    await p
      .locator('.scriptReport')
      .getByText(/post-failure/)
      .waitFor();
    await button('Pre Request').click();
    await type('preRequest', 'while(true){}');
    await button('发送').click();
    await p.getByText(/脚本超时/).waitFor();
    await testInheritance(p, root, target);
    console.log('PASS: JS completions, sandbox, persistence, assertions, runtime chaining, clear, timeout');
  } catch (e) {
    console.log((await p.locator('section').last().innerText()).slice(0, 300));
    throw e;
  } finally {
    await p.close();
  }
}

async function testInheritance(p, root, target) {
  const api = async (path, body, method = 'POST') => {
    const r = await fetch(root + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.ok(r.ok, method + ' ' + path + ' ' + r.status);
    return r.json();
  };
  const name = randomUUID();
  const script = (letter) => ({
    preRequest:
      "bru.setVar('seq',(bru.getVar('seq')||'')+'" +
      letter +
      "'); req.setHeader('Authorization',bru.getVar('seq'))",
    postResponse: "bru.setVar('post',(bru.getVar('post')||'')+'" + letter + "')",
    tests:
      "test('order " +
      letter +
      "',()=>{expect(res.getBody().auth).to.equal('CABR');expect(bru.getVar('post')).to.equal('RBAC')})",
  });
  const add = (kind, parent_id, label, data = {}) =>
    api('nodes', { kind, parent_id, name: label + name, data: { ...empty, ...data } });
  const c = await add('collection', null, 'C');
  const tree = async () => (await (await fetch(root + '/api/tree')).json()).find((n) => n.id === c.id);
  try {
    const a = await add('folder', c.id, 'A');
    const b = await add('folder', a.id, 'B', script('B'));
    const req = await add('request', b.id, 'R', { url: target + '/inherited', ...script('R') });
    await p.reload();
    const modal = p.locator('dialog.groupSettings');
    const button = (scope, label) => scope.getByRole('button', { name: label, exact: true });
    for (const node of [c, a]) {
      const row = p.getByTitle(node.name, { exact: true }).locator('..');
      await row.hover();
      await row.getByTitle('编辑脚本').click();
      for (const [field, code] of Object.entries(script(node.name[0]))) {
        if (field === 'postResponse') await button(modal, 'Post Response').click();
        if (field === 'tests') await button(modal, 'Tests').click();
        await modal.getByLabel(field, { exact: true }).click();
        await p.keyboard.insertText(code);
      }
      await button(modal, '保存').click();
      await modal.waitFor({ state: 'detached' });
    }
    await p.reload();
    await p.getByTitle(req.name, { exact: true }).click();
    await p.getByRole('button', { name: /^Script/ }).click();
    await p.getByRole('button', { name: /继承的脚本/ }).click();
    const preview = p.locator('dialog.inherited[open]');
    assert.equal(await preview.locator('pre').count(), 9);
    await button(preview, '关闭').click();
    await button(p, '发送').click();
    await p.getByRole('button', { name: /测试结果/ }).click();
    await p.locator('.scriptReport strong').last().waitFor({ timeout: 20000 });
    const results = await p.locator('.scriptReport > div').allTextContents();
    assert.deepEqual(
      results.map((s) => s.slice(-1)),
      ['C', 'A', 'B', 'R'],
    );
    assert.ok(results.every((s) => s.includes('通过')));
    assert.ok(
      results[0].includes('[集合]') && results[1].includes('[文件夹]') && results[3].includes('[请求]'),
    );
    const latest = await tree();
    await api(
      'nodes/' + c.id,
      { ...latest, data: { ...latest.data, preRequest: "throw Error('stop-from-collection')" } },
      'PUT',
    );
    const stale = p.waitForResponse((r) => r.url() === root + '/api/send');
    await button(p, '发送').click();
    assert.equal((await stale).status(), 409);
    await p.getByText(/集合或文件夹已更新/).waitFor();
    await button(p, '发送').click();
    await p
      .locator('section')
      .last()
      .getByText(/stop-from-collection/)
      .waitFor();
    const stored = await fetch(root + '/api/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: req.id,
        storedVersion: req.version,
        expectedOrigin: target,
        environmentId: null,
      }),
    });
    assert.equal(stored.status, 400);
    console.log(
      'PASS: nested script editors, inheritance order, shared headers, sources, parent version check and pre-request stop',
    );
  } finally {
    await api('nodes/' + c.id, { version: (await tree()).version }, 'DELETE');
  }
}

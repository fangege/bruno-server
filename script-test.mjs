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
    await p.locator('.scriptReport').getByText(/post-failure/).waitFor();
    await button('Pre Request').click();
    await type('preRequest', 'while(true){}');
    await button('发送').click();
    await p.getByText(/脚本超时/).waitFor();
    console.log('PASS: JS completions, sandbox, persistence, assertions, runtime chaining, clear, timeout');
  } catch (e) {
    console.log((await p.locator('section').last().innerText()).slice(0, 300));
    throw e;
  } finally {
    await p.close();
  }
}

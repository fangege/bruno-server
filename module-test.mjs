import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { empty } from './model.ts';
export async function testModules(browser, root, parent, target) {
  const p = await browser.newPage();
  p.setDefaultTimeout(7500);
  p.on('dialog', (d) => (d.type() === 'confirm' ? d.accept() : d.dismiss()));
  const api = async (path, body, method = 'POST') =>
    fetch(root + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const add = async (kind, name, parent_id, data = {}) => {
    const r = await api('nodes', { kind, parent_id, name, data: { ...empty, ...data } });
    assert.ok(r.ok);
    return r.json();
  };
  const title = (n) => p.getByTitle(n, { exact: true });
  const cmd = async (n, label) => {
    await title(n).click({ button: 'right' });
    await p.getByRole('menuitem', { name: new RegExp('^' + label) }).click();
  };
  const name = 'lib-' + randomUUID();
  const button = (label) => p.getByRole('button', { name: label, exact: true });
  const tree = async () => await (await fetch(root + '/api/tree')).json();
  try {
    const folder = await add('folder', name, parent.id, {
      preRequest: "bru.setVar('path', require('./common').path())",
    });
    await add('js', 'helper', folder.id, {
      body: "exports.extra = require('./common').base; exports.value = 'changed'",
    });
    const req = await add('request', name + '-request', folder.id, {
      url: target + '/{{path}}',
      tests:
        "test('module-case',()=>{expect(require('./common')).to.equal(require('/" +
        name +
        "/common.js'));expect(require('./helper').extra).to.equal(123);expect(res.getBody().code).to.equal(0);expect(()=>require('node:fs')).to.throw();expect(()=>require('../../outside')).to.throw()})",
    });
    await p.goto(root);
    await cmd(name, '新建 JS 文件');
    await p.getByPlaceholder('名称', { exact: true }).fill('common');
    await button('创建').click();
    const editor = p.getByLabel('JavaScript 模块', { exact: true });
    await editor.click();
    await p.keyboard.type("require('/");
    await p
      .locator('.cm-tooltip-autocomplete')
      .getByText('/' + name + '/helper.js', { exact: true })
      .waitFor();
    await p.keyboard.press('Escape');
    await p.keyboard.press('Control+a');
    const source =
      "exports.base=123; const helper=require('./helper'); module.exports={path:()=>helper.value};";
    await p.keyboard.insertText(source);
    await p.getByText('本地草稿 · 未同步到服务器', { exact: true }).waitFor();
    await p.reload();
    await editor.waitFor();
    assert.match(await editor.innerText(), /helper.value/);
    await p.keyboard.press('Control+s');
    await p.getByText('JS 文件已保存', { exact: true }).waitFor();
    const file = (await tree()).find((n) => n.parent_id === folder.id && n.name === 'common.js');
    assert.equal(file.data.body, source);
    assert.equal(
      (await api('nodes', { kind: 'js', parent_id: folder.id, name: 'common', data: empty })).status,
      400,
    );
    await title(req.name).click();
    await button('发送').click();
    await p.getByRole('button', { name: /测试结果/ }).click();
    await p.locator('.scriptReport').getByText('通过', { exact: true }).waitFor();
    await cmd(name, '运行');
    await button('开始运行').click();
    await p.getByText('1 通过 · 0 失败').waitFor();
    await p.locator('dialog.groupRun').getByTitle('关闭').click();
    const updated = await api(
      'nodes/' + file.id,
      { ...file, data: { ...file.data, body: source + ' // v2' } },
      'PUT',
    );
    assert.ok(updated.ok);
    const stale = p.waitForResponse((r) => r.url() === root + '/api/send');
    await button('发送').click();
    assert.equal((await stale).status(), 409);
    console.log(
      'PASS: JS file creation, draft recovery, save, CommonJS resolution, cycles, scope, runner and stale module guard',
    );
  } finally {
    await p.close();
  }
}

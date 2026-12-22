import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { empty } from './model.ts';

export async function testMenu(browser, root, parent, target) {
  const p = await browser.newPage();
  p.setDefaultTimeout(7500);
  p.on('dialog', (d) => (d.type() === 'confirm' ? d.accept() : d.dismiss()));
  const id = randomUUID();
  async function add(kind, prefix, pid, data = {}) {
    const res = await fetch(root + '/api/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, parent_id: pid, name: prefix + id, data: { ...empty, ...data } }),
    });
    assert.ok(res.ok);
    return res.json();
  }
  const node = (n) => p.getByTitle(n, { exact: true });
  const menu = async (n, label) => {
    await node(n).click({ button: 'right' });
    await p.getByRole('menuitem', { name: new RegExp('^' + label) }).click();
  };
  const save = async (name, op) => {
    const dialog = p.locator('dialog[open]');
    await dialog.getByPlaceholder('名称').fill(name);
    await dialog.getByRole('button', { name: op, exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await node(name).waitFor();
  };
  const runner = p.locator('dialog.groupRun');
  try {
    const a = await add('folder', 'run', parent.id, {
      tests: "test('parent',()=>expect(res.getStatus()).to.equal(200))",
      vars: [{ name: 'privateDemo', secret: true, value: 'demo', enabled: true }],
    });
    await add('request', 'first', a.id, {
      url: target + '/changed',
      postResponse: "bru.setVar('path',res.getBody().path)",
    });
    const b = await add('folder', 'sub', a.id);
    await add('request', 'next', b.id, {
      url: target + '{{path}}',
      tests: "test('follow',()=>expect(res.getBody().code).to.equal(0))",
    });
    await p.goto(root);
    await node(a.name).hover();
    await node(a.name).locator('..').getByTitle('更多操作').click();
    await p.getByRole('menuitem', { name: '运行' }).click();
    await runner.getByText('开始运行').click();
    await runner.getByText('2 通过 · 0 失败').waitFor();
    await runner.getByTitle('关闭').click();
    await menu(b.name, '忽略');
    await p.getByText('批量运行将跳过此目录及子项').waitFor();
    await menu(a.name, '信息');
    await runner.getByText(/2 个请求 · 已忽略 1/).waitFor();
    await runner.getByTitle('关闭').click();
    await menu(a.name, '克隆');
    await save('clone' + id, '创建');
    const tree = await (await fetch(root + '/api/tree')).json();
    const copy = tree.find((n) => n.name === 'clone' + id);
    assert.equal(copy.data.vars[0].value, '');
    assert.equal(copy.data.vars[0].stored, true);
    assert.equal(copy.data.tests, a.data.tests);
    const children = tree.filter((n) => n.parent_id === copy.id);
    assert.equal(children.length, 2);
    assert.ok(children.some((n) => n.data.ignored));
    await menu(copy.name, '重命名');
    await save('renamed' + id, '保存');
    await menu('renamed' + id, '复制');
    await menu(a.name, '粘贴到此处');
    await save('paste' + id, '创建');
    await menu('paste' + id, '删除');
    await node('paste' + id).waitFor({ state: 'detached' });
    console.log(
      'PASS: group menus, nested run, runtime chain, ignore, encrypted clone, rename, copy/paste and delete',
    );
  } finally {
    await p.close();
  }
}

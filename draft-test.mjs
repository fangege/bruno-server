import assert from 'node:assert/strict';
import { empty } from './model.ts';
import { randomUUID } from 'node:crypto';

export async function testDrafts(browser, root, parent, target) {
  const wsName = 'temp-' + randomUUID();
  const name = 'draft-' + randomUUID();
  const node = await (
    await fetch(root + '/api/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        parent_id: parent.id,
        name,
        kind: 'request',
        data: { ...empty, url: target + '/start' },
      }),
    })
  ).json();
  const read = async () => (await (await fetch(root + '/api/tree')).json()).find((n) => n.id === node.id);
  const a = await browser.newPage();
  const b = await browser.newPage();
  const url = (p) => p.getByPlaceholder('Enter URL or {{baseUrl}}/path');
  const click = (p, text) => p.getByRole('button', { name: text, exact: true }).click();
  const stored = () => a.getByText('本地草稿 · 未同步到服务器', { exact: true }).waitFor();
  const save = async (p) => {
    await p.getByTitle('保存 Ctrl+S').click();
    await p.locator('.draftBanner').waitFor({ state: 'detached' });
  };
  try {
    for (const p of [a, b]) {
      p.setDefaultTimeout(5500);
      p.on('pageerror', (e) => console.log(e.message));
      await p.goto(root);
      await p.getByTitle(name, { exact: true }).click();
    }
    await url(a).fill(target + '/local');
    await stored();
    await a.reload();
    await stored();
    assert.equal(await url(a).inputValue(), target + '/local');
    assert.equal((await read()).data.url, target + '/start');
    await url(b).fill(target + '/remote');
    await save(b);
    const stale = a.waitForResponse((r) => r.url() === root + '/api/send');
    await click(a, '发送');
    assert.equal((await stale).status(), 409);
    await a.getByRole('dialog', { name: '请求版本冲突' }).waitFor();
    await click(a, '保留本地版本');
    await stored();
    assert.equal((await read()).data.url, target + '/remote');
    await save(a);
    assert.equal((await read()).data.url, target + '/local');
    await url(b).fill(target + '/other');
    await b.getByTitle('保存 Ctrl+S').click();
    await b.getByRole('dialog', { name: '请求版本冲突' }).waitFor();
    b.once('dialog', (d) => d.accept());
    await click(b, '使用服务端版本');
    await b.locator('.draftPanel').waitFor({ state: 'detached' });
    assert.equal(await url(b).inputValue(), target + '/local');
    await url(a).fill(target + '/discard');
    await stored();
    a.once('dialog', (d) => d.accept());
    await click(a, '放弃修改');
    await a.locator('.draftBanner').waitFor({ state: 'detached' });
    assert.equal(await url(a).inputValue(), target + '/local');
    await click(a, 'Body');
    await a.getByLabel('Body format').selectOption('json');
    await a.locator('.inside .cm-content').click();
    await a.keyboard.insertText('{"field":"draft-body"}');
    await stored();
    await a.getByTitle('切换工作区').click();
    await click(a, '新建工作区');
    await a.getByPlaceholder('工作区名称').fill(wsName);
    await click(a, '创建');
    await a.locator('.spaceTrigger').getByText(wsName, { exact: true }).waitFor();
    assert.equal(await a.locator('.draftBanner').count(), 0);
    await a.getByTitle('切换工作区').click();
    await a
      .locator('.spaceList button')
      .filter({ has: a.getByText('#1', { exact: true }) })
      .click();
    await stored();
    await a.getByRole('button', { name: /^Body/ }).click();
    assert.match(await a.locator('.inside .cm-content').innerText(), /draft-body/);
    let release, seen;
    const gate = new Promise((r) => (release = r));
    const reached = new Promise((r) => (seen = r));
    await a.route(
      '**/api/nodes/' + node.id,
      async (route) => {
        const response = await route.fetch();
        seen();
        await gate;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await a.getByTitle('保存 Ctrl+S').click();
    await reached;
    await url(a).fill(target + '/in-flight');
    release();
    await a.getByText('请求已保存', { exact: true }).waitFor();
    await stored();
    await a.reload();
    await stored();
    assert.equal(await url(a).inputValue(), target + '/in-flight');
    assert.equal((await read()).data.url, target + '/local');
    await url(a).fill(target + '/recover');
    await stored();
    const r = await fetch(root + '/api/nodes/' + node.id, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: (await read()).version }),
    });
    assert.ok(r.ok);
    await a.reload();
    await click(a, '找回草稿');
    await click(a, '另存为');
    await click(a, '创建');
    await a.locator('dialog').waitFor({ state: 'detached' });
    assert.equal(await url(a).inputValue(), target + '/recover');
    assert.equal(await a.locator('.draftBanner').count(), 0);
    console.log(
      'PASS: IndexedDB recovery, concurrent clients, stale send/save rejection, both conflict choices, discard and orphan recovery',
    );
  } finally {
    await a.close();
    await b.close();
    const ws = (await (await fetch(root + '/api/workspaces')).json()).find((w) => w.name === wsName);
    if (ws)
      assert.ok(
        (
          await fetch(root + '/api/workspaces/' + ws.id, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: ws.name, version: ws.version }),
          })
        ).ok,
      );
  }
}

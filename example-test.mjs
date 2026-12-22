import { empty } from './model.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { parseCollection } from './imports.ts';
export async function testExamples(browser, root, parent, target) {
  const imported = parseCollection([
    {
      path: 'demo/one.bru',
      text: `meta {
  name: One
  type: http
}

post {
  url: https://example.com/
}

example {
  name: Success
  request: {
    method: post
    url: https://example.com/
    mode: json
    body:json: {
      {"ok":true}
    }
  }
}`,
    },
  ]);
  assert.equal(JSON.parse(imported.children[0].data.examples[0].body).ok, true);
  const p = await browser.newPage();
  p.setDefaultTimeout(6000);
  const name = 'examples-' + randomUUID();
  const created = await fetch(root + '/api/nodes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      kind: 'request',
      parent_id: parent.id,
      name,
      data: {
        ...empty,
        method: 'POST',
        url: target + '/original',
        mode: 'json',
        body: '{"id":1}',
        vars: [{ name: 'uid', enabled: true, value: 'alice' }],
        headers: [{ name: 'Authorization', value: '{{uid}}', enabled: true }],
      },
    }),
  });
  assert.ok(created.ok);
  const node = await created.json();
  const read = async () => (await (await fetch(root + '/api/tree')).json()).find((n) => n.id === node.id);
  const picker = p.getByLabel('Examples', { exact: true });
  const dialog = p.getByRole('dialog', { name: '请求示例' });
  const field = dialog.getByPlaceholder('示例名称');
  const save = async (label) => {
    await field.fill(label);
    await dialog.getByRole('button', { name: '保存示例' }).click();
    await dialog.waitFor({ state: 'detached' });
  };
  try {
    await p.goto(root);
    const title = p.getByTitle(name, { exact: true });
    await title.click();
    await p.getByPlaceholder('Enter URL or {{baseUrl}}/path').fill(target + '/draft');
    await title.click({ button: 'right' });
    await p.getByRole('menuitem', { name: '新建 Example' }).click();
    await save('正常');
    await picker.selectOption('new');
    const header = dialog.getByPlaceholder('Value', { exact: true }).first();
    await header.fill('');
    await header.pressSequentially('{{ui');
    await dialog.locator('.suggest').getByText('{{uid}}', { exact: true }).click();
    assert.equal(await header.inputValue(), '{{uid}}');
    await header.fill('invalid');
    await dialog.getByLabel('Request body', { exact: true }).click();
    await p.keyboard.press('Control+a');
    await p.keyboard.insertText('{"id":2}');
    await dialog.getByLabel('Example Tests').click();
    await p.keyboard.insertText("test('example test',()=>expect(res.getBody().body.id).to.equal(2))");
    await save('异常');
    const saved = await read();
    assert.equal(saved.data.examples.length, 2);
    assert.equal(saved.data.url, target + '/original');
    assert.equal(saved.data.examples[0].headers[0].value, '{{uid}}');
    await p.getByText('本地草稿 · 未同步到服务器', { exact: true }).waitFor();
    await p.reload();
    const send = async (label, id, auth) => {
      await picker.selectOption({ label });
      const run = p.waitForResponse((r) => r.url() === root + '/api/send');
      await p.getByRole('button', { name: '发送', exact: true }).click();
      const r = await run;
      assert.equal(r.status(), 200);
      assert.equal(r.request().postDataJSON().data.examples, undefined);
      const output = JSON.parse((await r.json()).body);
      assert.equal(output.path, '/draft');
      assert.equal(output.auth, auth);
      assert.equal(output.body.id, id);
    };
    p.once('dialog', (d) => d.accept());
    await send('异常', 2, 'invalid');
    await p.getByRole('button', { name: /测试结果/ }).click();
    await p
      .locator('.scriptReport')
      .getByText(/example test/)
      .waitFor();
    assert.equal(await picker.inputValue(), saved.data.examples[1].id);
    await picker.selectOption('restore');
    await send('正常', 1, 'alice');
    const stale = await fetch(root + '/api/nodes/' + node.id + '/examples', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: node.version, values: [] }),
    });
    assert.equal(stale.status, 409);
    assert.equal((await read()).version, saved.version);
    await p.getByTitle('异常', { exact: true }).click();
    await save('错误');
    await p.getByTitle('错误', { exact: true }).click();
    p.once('dialog', (d) => d.accept());
    await dialog.getByRole('button', { name: '删除示例' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal((await read()).data.examples.length, 1);
    await p.getByTitle('保存 Ctrl+S').click();
    await p.getByText('请求已保存', { exact: true }).waitFor();
    assert.equal((await read()).data.examples.length, 1);
    console.log(
      'PASS: Bruno example import, multiple saved examples, headers, body, draft isolation, send, rename and delete',
    );
  } finally {
    await p.close();
  }
}

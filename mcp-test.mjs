import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
async function session(env, fn) {
  const client = new Client({ name: 'bruno-test', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('./mcp.ts', import.meta.url))],
    env: { BRUNO_PORT: '3197', ...env },
  });
  try {
    await client.connect(transport);
    const call = async (name, args = {}, fail = false) => {
      const r = await client.callTool({ name, arguments: args });
      assert.equal(Boolean(r.isError), fail, name + ' unexpected result');
      return fail ? null : JSON.parse(r.content[0].text);
    };
    await fn(
      call,
      (await client.listTools()).tools.map((t) => t.name),
    );
  } finally {
    await client.close();
  }
}
export async function testMcp(parent, target, tree) {
  await session({}, async (call, tools) => {
    assert.deepEqual(tools.sort(), ['bruno_get', 'bruno_history', 'bruno_list', 'bruno_list_workspaces']);
    assert.ok((await call('bruno_list', { search: parent.name })).items.some((n) => n.id === parent.id));
  });
  let request;
  await session({ BRUNO_MCP_WRITE: '1' }, async (call, tools) => {
    assert.ok(!tools.includes('bruno_run'));
    const folder = await call('bruno_create', { kind: 'folder', parent_id: parent.id, name: 'MCP Folder' });
    const created = await call('bruno_create', {
      kind: 'request',
      name: 'MCP Test',
      parent_id: folder.id,
      config: {
        url: target + '/test',
        method: 'POST',
        auth: 'basic',
        username: 'sample',
        password: '{{pass}}',
        mode: 'form',
        form: [{ name: 'q', value: 'private-form', enabled: true }],
      },
      vars: [{ name: 'pass', value: 'private-value', enabled: true }],
    });
    request = await call('bruno_update', {
      id: created.id,
      version: created.version,
      config: { url: target + '/changed' },
    });
    assert.equal(request.version, 2);
    await call('bruno_update', { id: created.id, version: 1, name: 'stale' }, true);
    const info = await call('bruno_get', { id: created.id });
    assert.equal(info.auth, 'basic');
    assert.ok(!JSON.stringify(info).includes('private-'));
    const saved = (await tree()).find((n) => n.id === created.id);
    assert.equal(saved.data.password, '{{pass}}');
    assert.equal(saved.data.form[0].value, 'private-form');
    assert.equal(saved.data.url, target + '/changed');
  });
  const env = { BRUNO_MCP_RUN: request.id + ':2:0', BRUNO_MCP_ORIGIN: target };
  const args = { requestId: request.id, version: 2 };
  await session({ ...env, BRUNO_MCP_ORIGIN: 'https://example.org' }, async (call) =>
    call('bruno_run', args, true),
  );
  await session(env, async (call) => {
    await call('bruno_run', { ...args, version: 1 }, true);
    const response = await call('bruno_run', args);
    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(response).sort(), ['duration', 'size', 'status']);
    const first = { ...args, expectedCode: 0, expectedStatus: 200, maxMs: 30000 };
    const second = { ...args, expectedCode: 1 };
    const before = (await call('bruno_history', { requestId: request.id })).length;
    await call('bruno_batch_run', { cases: [first, { ...args, version: 99 }] }, true);
    assert.equal((await call('bruno_history', { requestId: request.id })).length, before);
    const suite = await call('bruno_batch_run', { cases: [first, second, first] });
    assert.deepEqual([suite.total, suite.passed, suite.failed, suite.skipped], [3, 1, 1, 1]);
    assert.equal(suite.results[1].checks.code, false);
    const all = await call('bruno_batch_run', {
      cases: [{ ...args, expectedStatus: 404 }, first],
      stopOnFailure: false,
    });
    assert.equal(all.results.length, 2);
    assert.equal(all.results[0].checks.status, false);
    assert.equal(all.results[1].passed, true);
    console.log('PASS: batch run permissions, status, time, JSON code and stop-on-failure');
    assert.equal((await call('bruno_history', { requestId: request.id }))[0].status, 200);
  });
  console.log(
    'PASS: MCP stdio discovery, read/write, redaction, partial patch, version, origin, send and history',
  );
}

export async function testRemoteMcp(parent, root) {
  const url = new URL(root + '/mcp');
  const clients = [1, 2].map((i) => new Client({ name: 'remote-' + i, version: '1' }));
  try {
    await Promise.all(clients.map((c) => c.connect(new StreamableHTTPClientTransport(url))));
    const [a, b] = clients;
    const names = (await a.listTools()).tools.map((t) => t.name);
    assert.ok(names.includes('bruno_update') && !names.includes('bruno_run'));
    async function invoke(c, name, args) {
      const r = await c.callTool({ name, arguments: args });
      assert.ok(!r.isError, name);
      return JSON.parse(r.content[0].text);
    }
    const items = [
      { kind: 'folder', parent_id: parent.id, name: 'Bulk', ref: 'folder' },
      {
        kind: 'request',
        name: 'Read',
        ref: 'read',
        parentRef: 'folder',
        config: {
          method: 'GET',
          url: '{{baseUrl}}/read',
          headers: [{ name: 'X-Sample', enabled: true, value: 'hello' }],
        },
      },
      {
        kind: 'request',
        name: 'Save',
        ref: 'save',
        parentRef: 'folder',
        config: { method: 'POST', url: '{{baseUrl}}/save' },
      },
      {
        kind: 'environment',
        name: 'Test Batch',
        ref: 'env',
        parent_id: parent.id,
        vars: [{ name: 'baseUrl', value: 'https://example.org', enabled: true }],
      },
    ];
    const preview = await invoke(a, 'bruno_batch_create', { items, dryRun: true });
    assert.ok(preview.results.every((r) => r.id === null && r.action === 'create'));
    const created = await invoke(a, 'bruno_batch_create', { items });
    assert.ok(created.results.every((r) => r.id > 0 && r.action === 'create'));
    const again = await invoke(b, 'bruno_batch_create', { items });
    assert.ok(again.results.every((r) => r.action === 'reuse'));
    const read = created.results[1];
    const patch = {
      ref: 'read',
      kind: 'request',
      name: 'Read',
      parent_id: created.results[0].id,
      config: { url: '{{baseUrl}}/v2/read' },
    };
    const plan = await invoke(b, 'bruno_sync', { items: [patch], dryRun: true });
    assert.deepEqual(plan.results[0], { ref: 'read', id: read.id, version: 1, action: 'update' });
    const rejected = async (changes) => {
      const r = await a.callTool({ name: 'bruno_sync', arguments: { items: changes } });
      assert.ok(r.isError);
    };
    await rejected([patch]);
    const changes = [{ ...patch, id: read.id, version: read.version }];
    const synced = await invoke(a, 'bruno_sync', { items: changes });
    assert.equal(synced.results[0].version, 2);
    assert.equal((await invoke(b, 'bruno_get', { id: read.id })).headers[0].name, 'X-Sample');
    assert.equal((await invoke(a, 'bruno_sync', { items: [patch] })).results[0].action, 'reuse');
    await rejected([{ ref: 'bad', kind: 'folder', name: 'Rollback', parent_id: parent.id }, ...changes]);
    assert.equal((await invoke(a, 'bruno_list', { parent_id: parent.id, search: 'Rollback' })).total, 0);
    console.log('PASS: batch nested creation, deduplication, dry run, merge, stale version rollback');
    const item = await invoke(a, 'bruno_create', {
      kind: 'request',
      name: 'Remote test',
      parent_id: parent.id,
      config: { url: 'https://example.org', method: 'GET' },
    });
    const updated = await invoke(b, 'bruno_update', {
      id: item.id,
      version: item.version,
      name: 'Remote updated',
    });
    assert.equal(updated.version, 2);
    const [itemA, itemB] = await Promise.all(clients.map((c) => invoke(c, 'bruno_get', { id: item.id })));
    assert.deepEqual(itemA, itemB);
    assert.equal(itemA.name, 'Remote updated');
    assert.equal((await fetch(url)).status, 405);
    assert.equal(
      (await fetch(url, { method: 'OPTIONS', headers: { Origin: 'https://invalid.example.org' } })).status,
      403,
    );
    const preflight = await fetch(url, {
      method: 'OPTIONS',
      headers: { Origin: 'https://agent.example.org' },
    });
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://agent.example.org');
    assert.equal(
      (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' }))
        .status,
      400,
    );
    console.log(
      'PASS: remote MCP concurrent clients, read/write, version, origin and malformed request checks',
    );
  } finally {
    await Promise.all(clients.map((c) => c.close()));
  }
}

export async function testWorkspaces(page, root, parent, target) {
  const name = 'ws-' + crypto.randomUUID();
  const request = async (workspaceId, path, method = 'GET', body, status = 200) => {
    const r = await fetch(root + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Workspace-Id': String(workspaceId) },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, status, method + ' ' + path);
    return r.json();
  };
  const list = () => request(1, 'workspaces');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const trigger = page.getByTitle('切换工作区');
  const input = page.getByPlaceholder('工作区名称');
  try {
    await page.reload();
    await trigger.click();
    await button('新建工作区').click();
    await input.fill(name);
    await button('创建').click();
    await page.locator('.spaceTrigger').getByText(name, { exact: true }).waitFor();
    const w = (await list()).find((w) => w.name === name);
    const id = w.id;
    await trigger.click();
    await button('重命名').click();
    await input.fill(name + '-edit');
    await button('保存').click();
    await page
      .locator('.spaceTrigger')
      .getByText(name + '-edit', { exact: true })
      .waitFor();
    await page.reload();
    await page
      .locator('.spaceTrigger')
      .getByText(name + '-edit', { exact: true })
      .waitFor();
    assert.deepEqual(await request(id, 'tree'), []);
    assert.deepEqual(await request(id, 'history'), []);
    await request('abc', 'tree', 'GET', undefined, 400);
    await request(id, 'order', 'POST', { parent_id: null, ids: [parent.id] }, 400);
    await request(id, 'nodes/' + parent.id, 'DELETE', { version: parent.version }, 409);
    await request(id, 'nodes/' + parent.id, 'PUT', { version: parent.version, name, data: parent.data }, 409);
    const other = (await request(1, 'tree')).find((n) => n.kind === 'request' && n.parent_id === parent.id);
    assert.ok(other);
    await request(
      id,
      'send',
      'POST',
      { requestId: other.id, environmentId: null, storedVersion: other.version, expectedOrigin: target },
      400,
    );
    const globals = await request(1, 'globals');
    await request(id, 'globals', 'PUT', {
      vars: [{ name: 'workspaceUrl', enabled: true, value: target }],
      version: 1,
    });
    assert.deepEqual(await request(1, 'globals'), globals);
    const token = crypto.randomUUID();
    await request(id, 'cookies', 'POST', { session: token, action: 'set', cookie: 'only=one', url: target });
    assert.deepEqual(await request(1, 'cookies', 'POST', { session: token, action: 'list' }), []);
    await session({ BRUNO_MCP_WRITE: '1' }, async (call) => {
      const space = await call('bruno_create_workspace', { name: name + '-agent' });
      assert.ok((await call('bruno_list_workspaces')).some((s) => s.id === space.id));
      const params = { workspaceId: id };
      await call('bruno_get', { ...params, id: parent.id }, true);
      await call('bruno_create', { ...params, kind: 'folder', name, parent_id: parent.id }, true);
      await call(
        'bruno_sync',
        {
          ...params,
          items: [{ ref: 'x', id: parent.id, version: parent.version, kind: 'collection', name }],
        },
        true,
      );
      const { results } = await call('bruno_batch_create', {
        ...params,
        items: [
          { ref: 'root', kind: 'collection', name: parent.name },
          {
            ref: 'r',
            parentRef: 'root',
            kind: 'request',
            name: 'Ping',
            config: { url: '{{workspaceUrl}}/changed' },
          },
        ],
      });
      const [a, b] = await Promise.all(
        [id, space.id].map((workspaceId) => call('bruno_list', { workspaceId })),
      );
      assert.equal(a.total, 2);
      assert.equal(b.total, 0);
      const requestId = results[1].id;
      await request(id, 'send', 'POST', {
        requestId,
        environmentId: null,
        storedVersion: 1,
        expectedOrigin: target,
      });
      assert.equal((await call('bruno_history', params))[0].request_id, requestId);
      assert.equal((await call('bruno_history', { requestId })).length, 0);
    });
    const select = async (id) => {
      await trigger.click();
      await page
        .locator('.spaceList button')
        .filter({ has: page.getByText('#' + id, { exact: true }) })
        .click();
    };
    await select(1);
    await page.getByTitle(parent.name, { exact: true }).waitFor();
    await select(id);
    await trigger.click();
    await page.locator('.spaces').getByRole('button', { name: '删除', exact: true }).click();
    await input.fill(name + '-edit');
    await button('确认删除').click();
    await page
      .locator('.spaceTrigger')
      .getByText((await list()).find((s) => s.id === 1).name, { exact: true })
      .waitFor();
    await request(id, 'tree', 'GET', undefined, 404);
    assert.ok((await request(1, 'tree')).some((n) => n.id === parent.id));
    console.log(
      'PASS: workspace lifecycle, concurrent MCP scopes, tree, cookies, globals, history, execution and cross-workspace guards',
    );
  } finally {
    for (const w of await list())
      if ([name, name + '-edit', name + '-agent'].includes(w.name))
        await request(1, 'workspaces/' + w.id, 'DELETE', w);
  }
}

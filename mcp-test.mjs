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
    assert.deepEqual(tools.sort(), ['bruno_get', 'bruno_history', 'bruno_list']);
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

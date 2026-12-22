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

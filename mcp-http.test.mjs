import { test } from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { mountMcp } from './mcp-http.ts';

test('HTTP MCP token protects tool discovery; read-only exposes no writes', async () => {
  process.env.BRUNO_MCP_TOKEN = 'local-test';
  process.env.BRUNO_MCP_DEBUG = '0';
  process.env.BRUNO_MCP_WRITE = '0';
  process.env.BRUNO_MCP_RUN = '';
  const app = express();
  mountMcp(app, 3100, []);
  const listener = app.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const url = new URL('http://127.0.0.1:' + listener.address().port + '/mcp');
  const client = new Client({ name: 'token-test', version: '1' });
  try {
    for (const Authorization of ['', 'Bearer bogus-test', 'Bearer local-fake']) {
      const r = await fetch(url, { method: 'POST', headers: { Authorization } });
      assert.equal(r.status, 401);
    }
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: 'Bearer local-test' } },
      }),
    );
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), [
      'bruno_get',
      'bruno_get_test_report',
      'bruno_history',
      'bruno_list',
      'bruno_list_examples',
      'bruno_list_test_runs',
      'bruno_list_workspaces',
    ]);
    process.env.BRUNO_MCP_DEBUG = '1';
    assert.equal((await fetch(url, { method: 'POST' })).status, 401);
    assert.equal((await client.listTools()).tools.length, 24);
    delete process.env.BRUNO_MCP_DEBUG;
  } finally {
    await client.close();
    listener.close();
  }
});

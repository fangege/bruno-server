import http from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { webAccess, webAuth } from './access.ts';
import { mountMcp } from './mcp-http.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

test('remote Web origin and credentials are isolated from MCP', async () => {
  const app = express();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const local = 'http://127.0.0.1:' + port,
    publicOrigin = 'https://team.example.org';
  const client = new Client({ name: 'remote-check', version: '1' });
  try {
    assert.throws(() => webAccess([local], publicOrigin));
    process.env.BRUNO_MCP_TOKEN = 'sample-mcp';
    process.env.BRUNO_WEB_PASSWORD = 'sample-web';
    mountMcp(app, port, [local]);
    app.use(webAccess([local], publicOrigin, process.env.BRUNO_WEB_PASSWORD));
    app.get('/api/tree', (_req, res) => res.json([]));
    const auth = webAuth('sample-web');
    const get = (authorization, origin, host = 'team.example.org') =>
      new Promise((resolve, reject) => {
        http
          .get(local + '/api/tree', { headers: { host, origin, authorization } }, (res) => {
            res.resume();
            resolve(res.statusCode);
          })
          .on('error', reject);
      });
    assert.equal(await get('', publicOrigin), 401);
    assert.equal(await get('Bearer sample-mcp', publicOrigin), 401);
    assert.equal(await get(auth, 'https://wrong.example'), 403);
    assert.equal(await get(auth, publicOrigin, 'wrong.example'), 403);
    assert.equal(await get(auth, publicOrigin), 200);
    await client.connect(
      new StreamableHTTPClientTransport(new URL(local + '/mcp'), {
        requestInit: { headers: { Authorization: 'Bearer sample-mcp' } },
      }),
    );
    const reply = await client.callTool({ name: 'bruno_list', arguments: {} });
    assert.equal(JSON.parse(reply.content[0].text).total, 0);
  } finally {
    await client.close();
    server.close();
  }
});

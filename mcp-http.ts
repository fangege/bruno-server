import express from 'express';
import { timingSafeEqual } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createBrunoMcp } from './mcp-tools.ts';

export function mountMcp(app: express.Express, port: number, localOrigins: string[]) {
  const token = process.env.BRUNO_MCP_TOKEN;
  const expected = token ? Buffer.from('Bearer ' + token) : null;
  const origins = new Set([
    ...localOrigins,
    ...(process.env.BRUNO_MCP_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  ]);
  // Fail fast on invalid tool permissions before starting a listener.
  createBrunoMcp(port);
  app.all('/mcp', (req, res, next) => {
    res.set('Cache-Control', 'no-store').vary('Origin');
    const origin = req.get('Origin');
    if (origin !== undefined) {
      if (!origins.has(origin)) return res.sendStatus(403);
      res.set({
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers':
          'Content-Type, Authorization, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
        'Access-Control-Expose-Headers': 'MCP-Protocol-Version, Mcp-Session-Id',
      });
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (expected) {
      const provided = Buffer.from(req.get('Authorization') ?? '');
      if (provided.length !== expected.length || !timingSafeEqual(expected, provided))
        return res.set('WWW-Authenticate', 'Bearer').status(401).end();
    }
    if (req.method !== 'POST') return res.set('Allow', 'POST, OPTIONS').status(405).end();
    if (!req.is('application/json')) return res.sendStatus(415);
    next();
  });
  const snapshots = process.env.BRUNO_MCP_DEBUG === '1' || process.env.BRUNO_MCP_SNAPSHOT === '1';
  app.post('/mcp', express.json({ limit: snapshots ? '12mb' : '1mb', strict: false }), async (req, res) => {
    // New server per POST: stateless transports must not share request IDs across agents.
    const server = createBrunoMcp(port);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once('close', () => {
      void server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent)
        res
          .status(500)
          .json({ jsonrpc: '2.0', error: { code: -32603, message: 'MCP request failed' }, id: null });
      else res.end();
    }
  });
  const onParseError: express.ErrorRequestHandler = (err, _req, res, _next) => {
    const large = err.status === 413;
    res
      .status(large ? 413 : 400)
      .json({
        jsonrpc: '2.0',
        id: null,
        error: { code: large ? -32600 : -32700, message: large ? 'Request too large' : 'Invalid JSON' },
      });
  };
  app.use('/mcp', onParseError);
}

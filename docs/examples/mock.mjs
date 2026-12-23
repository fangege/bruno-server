// 与 workspace.json 配套。无外部依赖，不写入数据。
import { createServer } from 'node:http';

const server = createServer(async (req, res) => {
  function reply(status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  }
  if (req.headers['x-demo-client'] !== 'bruno-demo') return reply(403, { code: 'CLIENT_REQUIRED' });
  if (req.method === 'GET' && req.url === '/products?sku=book') {
    return reply(200, { code: 'OK', id: 'p-101', price: 12 });
  }
  if (req.method !== 'POST' || req.url !== '/quote') return reply(404, { code: 'NOT_FOUND' });
  try {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 4096) return reply(413, { code: 'TOO_LARGE' });
    }
    const { productId, quantity } = JSON.parse(body);
    if (productId !== 'p-101') return reply(404, { code: 'UNKNOWN_PRODUCT' });
    if (!Number.isInteger(quantity) || quantity < 1) return reply(422, { code: 'INVALID_QUANTITY' });
    reply(200, { code: 'OK', amount: 12 * quantity });
  } catch {
    reply(400, { code: 'INVALID_JSON' });
  }
});
server.listen(3219, '127.0.0.1', () => console.log('Bruno demo http://127.0.0.1:3219'));

import express from 'express';
import mysql, { type RowDataPacket, type ResultSetHeader } from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { layersFor } from './variables.ts';
import { rows as variables, create, save, id, data, Problem, type Item } from './model.ts';
import { execute, prepare } from './execute.ts';

const env = process.env;
if (!env.DB_NAME || !env.DB_HOST || !env.DB_USER || !env.DB_PASSWORD)
  throw Error('Missing database configuration');
const pool = mysql.createPool({
  host: env.DB_HOST,
  port: Number(env.DB_PORT || 3306),
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  connectionLimit: 6,
  charset: 'utf8mb4',
});
for (const sql of (await readFile(new URL('./schema.sql', import.meta.url), 'utf8')).split(';'))
  if (sql.trim()) await pool.query(sql);
const port = Number(env.PORT || 3100);
const origins = ['localhost', '127.0.0.1'].map((host) => 'http://' + host + ':' + port);
const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((x) => x.trim());
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  if (
    !origins.includes('http://' + req.headers.host) ||
    (req.headers.origin && !origins.includes(req.headers.origin)) ||
    (req.headers['sec-fetch-site'] === 'cross-site' && req.path.startsWith('/api/'))
  )
    return res.sendStatus(403);
  if (!['GET', 'HEAD'].includes(req.method) && !req.is('application/json')) return res.sendStatus(415);
  res
    .set('X-Content-Type-Options', 'nosniff')
    .set('Cache-Control', 'no-store')
    .set(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    );
  next();
});
app.use(express.json({ limit: '1mb' }));
app.use(express.static('build'));
async function nodes() {
  const [rows] = await pool.query<(RowDataPacket & Item)[]>(
    'SELECT id,parent_id,name,kind,data,version FROM bruno_nodes ORDER BY id',
  );
  return rows.map((r) => ({
    ...r,
    data: data.parse(typeof r.data === 'string' ? JSON.parse(r.data) : r.data),
  })) as Item[];
}
async function globals() {
  const [[r]] = await pool.query<RowDataPacket[]>('SELECT vars,version FROM bruno_globals WHERE id=1');
  return {
    vars: variables.parse(typeof r.vars === 'string' ? JSON.parse(r.vars) : r.vars),
    version: r.version,
  };
}
app.get('/api/globals', async (_, res) => res.json(await globals()));
app.put('/api/globals', async (req, res) => {
  const v = z.object({ vars: variables, version: id }).parse(req.body);
  const [result] = await pool.execute<ResultSetHeader>(
    'UPDATE bruno_globals SET vars=?,version=version+1 WHERE id=1 AND version=?',
    [JSON.stringify(v.vars), v.version],
  );
  if (!result.affectedRows) return res.status(409).json({ error: '全局变量已更新，请刷新后重试' });
  res.json({ ...v, version: v.version + 1 });
});
app.get('/api/tree', async (_, res) => res.json(await nodes()));
app.get('/api/history', async (_, res) => {
  const [rows] = await pool.query('SELECT * FROM bruno_history ORDER BY id DESC LIMIT 100');
  res.json(rows);
});
function checkParent(v: z.infer<typeof create>, list: Item[]) {
  let parent = list.find((n) => n.id === v.parent_id);
  if (
    v.kind === 'collection'
      ? v.parent_id !== null
      : !parent || !(parent.kind === 'collection' || (parent.kind === 'folder' && v.kind !== 'environment'))
  )
    throw new Problem('请选择有效的上级集合或文件夹');
  for (let depth = 1; parent; depth++) {
    if (depth >= 13) throw new Problem('目录层级过深');
    parent = list.find((n) => n.id === parent!.parent_id);
  }
}
app.post('/api/nodes', async (req, res) => {
  const v = create.parse(req.body);
  checkParent(v, await nodes());
  const [result] = await pool.execute<ResultSetHeader>(
    'INSERT INTO bruno_nodes (parent_id,kind,name,data) VALUES (?,?,?,?)',
    [v.parent_id, v.kind, v.name, JSON.stringify(v.data)],
  );
  res.status(201).json({ ...v, id: result.insertId, version: 1 });
});
app.put('/api/nodes/:id', async (req, res) => {
  const nodeId = id.parse(Number(req.params.id));
  const v = save.extend({ version: id, parent_id: id.nullable().optional() }).parse(req.body);
  if (v.parent_id !== undefined) {
    const list = await nodes();
    const item = list.find((n) => n.id === nodeId);
    if (!item) throw new Problem('记录已删除');
    if (item.parent_id !== v.parent_id) {
      if (item.kind !== 'request') throw new Problem('仅支持移动请求');
      checkParent({ ...item, parent_id: v.parent_id }, list);
    }
  }
  const [result] = await pool.execute<ResultSetHeader>(
    'UPDATE bruno_nodes SET name=?,data=?,parent_id=COALESCE(?,parent_id),version=version+1 WHERE id=? AND version=?',
    [v.name, JSON.stringify(v.data), v.parent_id ?? null, nodeId, v.version],
  );
  if (!result.affectedRows) return res.status(409).json({ error: '数据已更新或删除，请保留草稿并刷新页面' });
  res.json({ ...v, version: v.version + 1 });
});
app.delete('/api/nodes/:id', async (req, res) => {
  const [result] = await pool.execute<ResultSetHeader>('DELETE FROM bruno_nodes WHERE id=? AND version=?', [
    id.parse(Number(req.params.id)),
    id.parse(req.body.version),
  ]);
  if (!result.affectedRows) return res.status(409).json({ error: '数据已变化，请刷新页面' });
  res.json({ ok: true });
});
app.post('/api/send', async (req, res) => {
  const base = z.object({ requestId: id, environmentId: id.nullable() });
  const v = z
    .union([base.extend({ storedVersion: id, expectedOrigin: z.string() }), base.extend({ data })])
    .parse(req.body);
  const list = await nodes();
  const request = list.find((n) => n.id === v.requestId && n.kind === 'request');
  if (!request) throw new Problem('找不到请求');
  const layers = layersFor(list, request, v.environmentId, (await globals()).vars);
  const stored = 'storedVersion' in v;
  if (stored && request.version !== v.storedVersion) return res.status(409).json({ error: '请求版本已变化' });
  const config = prepare(stored ? request.data : v.data, layers);
  if (stored && config.url.origin !== v.expectedOrigin) throw new Problem('目标来源不匹配');
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
  const result = await execute(config, signal, allowed).catch((error) => {
    if (error instanceof Problem) throw error;
    throw new Problem(signal.aborted ? '请求超时或取消' : '发送失败：' + (error.code || '目标无响应'));
  });
  let warning = '';
  try {
    await pool.execute('INSERT INTO bruno_history (request_id,method,status,duration) VALUES (?,?,?,?)', [
      request.id,
      config.method,
      result.status,
      result.duration,
    ]);
  } catch {
    warning = '请求已发送，但历史记录未保存';
  }
  if (stored) {
    const { status, duration, size } = result;
    return res.json({ status, duration, size, warning });
  }
  res.json({ ...result, warning });
});
const onError: express.ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof z.ZodError) return res.status(400).json({ error: '参数有误，请检查名称及请求配置' });
  if (error instanceof Problem) return res.status(400).json({ error: error.message });
  if (error.status === 413) return res.status(413).json({ error: '请求超过 1 MB' });
  console.error(error.code || error.name);
  res.status(500).json({ error: '操作失败，请检查服务和数据库连接' });
};
app.use(onError);
app.listen(port, '127.0.0.1', () => console.log('Bruno Web ' + origins[1]));

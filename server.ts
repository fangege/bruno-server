import { workspaceSnapshot } from './workspace-snapshot.ts';
import { mountReports } from './test-reports.ts';
import { mountWorkspaces, migrateWorkspaces } from './workspaces.ts';
import { applyBatch, checkParent, BatchConflict } from './batch.ts';
import { webAccess } from './access.ts';
import { mountMcp } from './mcp-http.ts';
import { master, seal, unlock, mask, mergeSecrets } from './secrets.ts';
import { cookieStore, cookieInput, purgeExpired } from './cookies.ts';
import express from 'express';
import mysql, { type RowDataPacket, type ResultSetHeader } from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { saveModule } from './js-files.ts';
import { moduleFiles, moduleVersions } from './variables.ts';
import { layersFor, parentsFor, hasScripts } from './variables.ts';
import { examples, rows as variables, create, save, id, data, Problem, type Item } from './model.ts';
import { execute, prepare, TargetDenied } from './execute.ts';

import { databaseConfig } from './database.ts';

const env = process.env;
master();
const pool = mysql.createPool({
  ...databaseConfig(),
  connectionLimit: 6,
  charset: 'utf8mb4',
});
for (const sql of (await readFile(new URL('./schema.sql', import.meta.url), 'utf8')).split(';'))
  if (sql.trim()) await pool.query(sql);
await migrateWorkspaces(pool);
const cleanup = () => purgeExpired(pool).catch(() => console.warn('过期 Cookie 清理失败'));
void cleanup();
setInterval(cleanup, 60_000).unref();
const port = z.coerce
  .number()
  .int()
  .min(1)
  .max(65535)
  .parse(env.PORT || 3100);
const host = z
  .enum(['127.0.0.1', '0.0.0.0'])
  .parse(env.BRUNO_MCP_HOST || (env.BRUNO_WEB_ORIGIN ? '0.0.0.0' : '127.0.0.1'));
const origins = ['localhost', '127.0.0.1'].map((host) => 'http://' + host + ':' + port);
const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((x) => x.trim());
const app = express();
app.disable('x-powered-by');
app.get('/healthz', async (_, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});
mountMcp(app, port, origins);
app.use(webAccess(origins, env.BRUNO_WEB_ORIGIN, env.BRUNO_WEB_PASSWORD));
app.use((req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) && !req.is('application/json')) return res.sendStatus(415);
  res
    .set('X-Content-Type-Options', 'nosniff')
    .set('Cache-Control', 'no-store')
    .set(
      'Content-Security-Policy',
      req.path === '/script-worker.js'
        ? "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'"
        : "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    );
  next();
});
mountWorkspaces(app, pool);
app.use('/api/send', express.json({ limit: '16mb' }));
app.post('/api/import', express.json({ limit: '12mb' }), async (req, res) => {
  const { importCollection } = await import('./imports.ts');
  await importCollection(pool, req.body, res.locals.workspaceId);
  res.json({ ok: true });
});
app.post('/api/workspace-snapshot', express.json({ limit: '12mb' }), async (req, res) => {
  res.json(await workspaceSnapshot(pool, res.locals.workspaceId, req.body));
});
app.use(express.json({ limit: '1mb' }));
mountReports(app, pool);
app.use(express.static('build'));
async function nodes(workspaceId: number) {
  const [rows] = await pool.query<(RowDataPacket & Item)[]>(
    'SELECT id,parent_id,name,kind,data,version FROM bruno_nodes LEFT JOIN bruno_order ON node_id=id WHERE workspace_id=? ORDER BY position_index IS NULL,position_index,id',
    [workspaceId],
  );
  return rows
    .map((r) => ({
      ...r,
      data: data.parse(typeof r.data === 'string' ? JSON.parse(r.data) : r.data),
    }))
    .map((n) => ({ ...n, data: { ...n.data, vars: unlock(n.data.vars) } })) as Item[];
}
async function globals(workspaceId: number) {
  const [[r]] = await pool.query<RowDataPacket[]>('SELECT vars,version FROM bruno_globals WHERE id=?', [
    workspaceId,
  ]);
  if (!r) throw new Problem('工作区不存在');
  return {
    vars: unlock(variables.parse(typeof r.vars === 'string' ? JSON.parse(r.vars) : r.vars)),
    version: r.version,
  };
}
app.post('/api/curl', async (req, res) => {
  const { parseCurl } = await import('./curl.ts');
  const { text } = z.object({ text: z.string() }).parse(req.body);
  res.json(parseCurl(text));
});
app.post('/api/cookies', async (req, res) => {
  const input = cookieInput.parse(req.body);
  res.json(await cookieStore(pool, res.locals.workspaceId, input.session).manage(input));
});
app.post('/api/order', async (req, res) => {
  const { parent_id, ids } = z.object({ parent_id: id.nullable(), ids: z.array(id).min(1) }).parse(req.body);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [list] = await conn.execute<RowDataPacket[]>(
      "SELECT id FROM bruno_nodes WHERE workspace_id=? AND parent_id <=> ? AND kind <> 'environment' FOR UPDATE",
      [res.locals.workspaceId, parent_id],
    );
    const expected = new Set(list.map((r) => r.id));
    if (expected.size !== ids.length || !ids.every((i) => expected.delete(i)))
      throw new Problem('目录已变化，请刷新后重试');
    await conn.query(
      'INSERT INTO bruno_order (node_id,position_index) VALUES ? ON DUPLICATE KEY UPDATE position_index=VALUES(position_index)',
      [ids.map((i, k) => [i, k])],
    );
    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
});
app.get('/api/globals', async (_, res) => {
  const g = await globals(res.locals.workspaceId);
  res.json({ ...g, vars: mask(g.vars) });
});
app.put('/api/globals', async (req, res) => {
  const v = z.object({ vars: variables, version: id }).parse(req.body);
  const [result] = await pool.execute<ResultSetHeader>(
    'UPDATE bruno_globals SET vars=?,version=version+1 WHERE id=? AND version=?',
    [
      JSON.stringify(seal(mergeSecrets(v.vars, (await globals(res.locals.workspaceId)).vars))),
      res.locals.workspaceId,
      v.version,
    ],
  );
  if (!result.affectedRows) return res.status(409).json({ error: '全局变量已更新，请刷新后重试' });
  res.json({ ...v, vars: mask(v.vars), version: v.version + 1 });
});
const safeData = (d: Item['data']) => ({ ...d, vars: mask(d.vars) });
app.get('/api/tree', async (_, res) =>
  res.json((await nodes(res.locals.workspaceId)).map((n) => ({ ...n, data: safeData(n.data) }))),
);
app.get('/api/history', async (_, res) => {
  const [rows] = await pool.query(
    'SELECT h.* FROM bruno_history h JOIN bruno_nodes n ON n.id=h.request_id WHERE n.workspace_id=? ORDER BY h.id DESC LIMIT 100',
    [res.locals.workspaceId],
  );
  res.json(rows);
});
app.post('/api/batch', async (req, res) =>
  res.json(await applyBatch(pool, req.body, res.locals.workspaceId)),
);
app.post('/api/clone', async (req, res) => {
  const input = z
    .object({ id, version: id, parent_id: id.nullable(), name: save.shape.name })
    .parse(req.body);
  const workspace = res.locals.workspaceId;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [list] = await conn.query<(RowDataPacket & Item)[]>(
      'SELECT id,parent_id,kind,name,version FROM bruno_nodes LEFT JOIN bruno_order ON node_id=id WHERE workspace_id=? ORDER BY position_index IS NULL,position_index,id FOR UPDATE',
      [workspace],
    );
    const source = list.find((n) => n.id === input.id);
    if (!source || source.version !== input.version) throw new BatchConflict('复制来源已更新，请刷新重试');
    if (source.kind === 'js' || source.kind === 'environment') throw new Problem('请选择集合、文件夹或请求');
    if (list.some((n) => n.parent_id === input.parent_id && n.kind === source.kind && n.name === input.name))
      throw new Problem('目标目录存在同名节点');
    const originals = list.slice();
    async function copy(node: Item, parent_id: number | null, name: string) {
      checkParent({ kind: node.kind, parent_id }, list);
      // Copy encrypted data inside MySQL. Never expose secrets to the clipboard.
      const [r] = await conn.execute<ResultSetHeader>(
        'INSERT INTO bruno_nodes (workspace_id,parent_id,kind,name,data) SELECT workspace_id,?,kind,?,data FROM bruno_nodes WHERE workspace_id=? AND id=?',
        [parent_id, name, workspace, node.id],
      );
      list.push({ ...node, id: r.insertId, parent_id, name } as RowDataPacket & Item);
      for (const child of originals)
        if (child.parent_id === node.id) await copy(child, r.insertId, child.name);
      return r.insertId;
    }
    const newId = await copy(source, input.parent_id, input.name);
    await conn.commit();
    res.status(201).json({ id: newId });
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
});
app.post('/api/nodes', async (req, res) => {
  const v = create.parse(req.body);
  if (v.kind === 'js') return res.status(201).json(await saveModule(pool, res.locals.workspaceId, v));
  checkParent(v, await nodes(res.locals.workspaceId));
  const [result] = await pool.execute<ResultSetHeader>(
    'INSERT INTO bruno_nodes (workspace_id,parent_id,kind,name,data) VALUES (?,?,?,?,?)',
    [
      res.locals.workspaceId,
      v.parent_id,
      v.kind,
      v.name,
      JSON.stringify({ ...v.data, vars: seal(mergeSecrets(v.data.vars)) }),
    ],
  );
  res.status(201).json({ ...v, data: safeData(v.data), id: result.insertId, version: 1 });
});
// Example changes must not save unrelated request drafts or round-trip masked secrets.
app.put('/api/nodes/:id/examples', async (req, res) => {
  const nodeId = id.parse(Number(req.params.id));
  const { version, values } = z.object({ version: id, values: examples }).parse(req.body);
  const [result] = await pool.execute<ResultSetHeader>(
    "UPDATE bruno_nodes SET data=JSON_SET(data,'$.examples',JSON_EXTRACT(?, '$')),version=version+1 WHERE workspace_id=? AND id=? AND kind='request' AND version=?",
    [JSON.stringify(values), res.locals.workspaceId, nodeId, version],
  );
  if (!result.affectedRows) return res.status(409).json({ error: '请求或示例已变化，请刷新后重试' });
  res.json({ version: version + 1, examples: values });
});
app.put('/api/nodes/:id', async (req, res) => {
  const nodeId = id.parse(Number(req.params.id));
  const v = save.extend({ version: id, parent_id: id.nullable().optional() }).parse(req.body);
  const list = await nodes(res.locals.workspaceId);
  const item = list.find((n) => n.id === nodeId);
  if (!item || item.version !== v.version)
    return res.status(409).json({ error: '请求已更新或删除，请刷新后重试' });
  if (item.kind === 'request') v.data.examples = item.data.examples;
  if (item.kind === 'js')
    return res.json(
      await saveModule(
        pool,
        res.locals.workspaceId,
        { ...v, parent_id: v.parent_id === undefined ? item.parent_id : v.parent_id },
        item,
      ),
    );
  if (v.parent_id !== undefined) {
    if (item.parent_id !== v.parent_id) {
      if (item.kind !== 'request') throw new Problem('仅支持移动请求');
      checkParent({ ...item, parent_id: v.parent_id }, list);
    }
  }
  const [result] = await pool.execute<ResultSetHeader>(
    'UPDATE bruno_nodes SET name=?,data=?,parent_id=COALESCE(?,parent_id),version=version+1 WHERE workspace_id=? AND id=? AND version=?',
    [
      v.name,
      JSON.stringify({
        ...v.data,
        vars: seal(mergeSecrets(v.data.vars, list.find((n) => n.id === nodeId)?.data.vars)),
      }),
      v.parent_id ?? null,
      res.locals.workspaceId,
      nodeId,
      v.version,
    ],
  );
  if (!result.affectedRows) return res.status(409).json({ error: '数据已更新或删除，请保留草稿并刷新页面' });
  res.json({ ...v, data: safeData(v.data), version: v.version + 1 });
});
app.delete('/api/nodes/:id', async (req, res) => {
  const [result] = await pool.execute<ResultSetHeader>(
    'DELETE FROM bruno_nodes WHERE workspace_id=? AND id=? AND version=?',
    [res.locals.workspaceId, id.parse(Number(req.params.id)), id.parse(req.body.version)],
  );
  if (!result.affectedRows) return res.status(409).json({ error: '数据已变化，请刷新页面' });
  res.json({ ok: true });
});
app.post(['/api/send', '/api/test-send'], async (req, res) => {
  const base = z.object({ requestId: id, environmentId: id.nullable() });
  const v = z
    .union([
      base.extend({
        storedVersion: id,
        expectedOrigin: z.string().optional(),
        expectedCode: z.union([z.number(), z.string()]).optional(),
      }),
      base.extend({
        data,
        expectedOrigin: z.string().optional(),
        expectedGlobalsVersion: id.optional(),
        expectedEnvironmentVersion: id.optional(),
        expectedVersion: id.optional(),
        expectedModules: z.array(z.object({ id, version: id, path: z.string() })).optional(),
        expectedParents: z.array(z.object({ id, version: id })).optional(),
        session: z.uuid().optional(),
        files: z
          .array(z.object({ name: z.string().min(1), filename: z.string().min(1), bytes: z.string() }))
          .max(20)
          .optional(),
      }),
    ])
    .parse(req.body);
  const list = await nodes(res.locals.workspaceId);
  const request = list.find((n) => n.id === v.requestId && n.kind === 'request');
  if ('expectedVersion' in v && v.expectedVersion !== undefined && request?.version !== v.expectedVersion)
    return res.status(409).json({ error: '请求已更新或删除，尚未发送' });
  if (!request) throw new Problem('找不到请求');
  const parents = parentsFor(list, request.parent_id);
  if (!('storedVersion' in v)) {
    if (
      v.expectedModules &&
      JSON.stringify(v.expectedModules) !== JSON.stringify(moduleVersions(moduleFiles(list, parents[0].id)))
    )
      return res
        .status(409)
        .json({ error: '集合中的 JS 文件已变化，请检查后重新发送', parentConflict: true });
    const seen = v.expectedParents;
    if (
      seen
        ? seen.length !== parents.length ||
          parents.some((p, i) => seen[i].id !== p.id || seen[i].version !== p.version)
        : parents.some(hasScripts)
    )
      return res
        .status(409)
        .json({ error: '集合或文件夹已更新，请核对继承脚本后重试', parentConflict: true });
  }
  const globalData = await globals(res.locals.workspaceId);
  if (
    !('storedVersion' in v) &&
    ((v.expectedGlobalsVersion && globalData.version !== v.expectedGlobalsVersion) ||
      (v.expectedEnvironmentVersion &&
        list.find((n) => n.id === v.environmentId)?.version !== v.expectedEnvironmentVersion))
  )
    return res.status(409).json({ error: '变量或环境已更新' });
  const layers = layersFor(list, request, v.environmentId, globalData.vars);
  const stored = 'storedVersion' in v;
  if (stored && request.version !== v.storedVersion) return res.status(409).json({ error: '请求版本已变化' });
  if (stored && (hasScripts(request) || parents.some(hasScripts)))
    throw new Problem('旧版发送工具不执行脚本，请配置全局或集合执行授权并使用 bruno_run_request');
  const config = prepare(
    stored ? request.data : { ...v.data, vars: mergeSecrets(v.data.vars, request.data.vars) },
    layers,
    stored ? [] : v.files,
  );
  const jar = !stored && v.session ? cookieStore(pool, res.locals.workspaceId, v.session) : undefined;
  if (jar && !config.headers.cookie) {
    const cookie = await jar.header(config.url.href);
    if (cookie) config.headers.cookie = cookie;
  }
  if (v.expectedOrigin !== undefined && config.url.origin !== v.expectedOrigin)
    return res.status(403).json({ error: '目标来源不匹配' });
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
  const result = await execute(config, signal, allowed).catch((error) => {
    if (error instanceof Problem) throw error;
    throw new Problem(signal.aborted ? '请求超时或取消' : '发送失败：' + (error.code || '目标无响应'));
  });
  let warning = '';
  const incoming = result.headers['set-cookie'];
  if (jar && incoming?.length) {
    try {
      await jar.receive(config.url.href, incoming);
    } catch {
      warning = '请求已发送，但响应 Cookie 未保存。';
    }
  }
  try {
    await pool.execute('INSERT INTO bruno_history (request_id,method,status,duration) VALUES (?,?,?,?)', [
      request.id,
      config.method,
      result.status,
      result.duration,
    ]);
  } catch {
    warning += '请求已发送，但历史记录未保存';
  }
  if (stored) {
    const { status, duration, size } = result;
    let codeMatched;
    if (v.expectedCode !== undefined) {
      try {
        codeMatched = JSON.parse(result.body)?.code === v.expectedCode;
      } catch {
        codeMatched = false;
      }
    }
    return res.json({ status, duration, size, warning, codeMatched });
  }
  res.json({ ...result, warning });
});
const onError: express.ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof z.ZodError) return res.status(400).json({ error: '参数有误，请检查名称及请求配置' });
  if (error instanceof BatchConflict) return res.status(409).json({ error: error.message });
  if (error instanceof TargetDenied && _req.path === '/api/test-send')
    return res.status(403).json({ error: error.message });
  if (error instanceof Problem) return res.status(400).json({ error: error.message });
  if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: '名称已存在' });
  if (error.status === 413) return res.status(413).json({ error: '请求超过大小限制' });
  console.error(error.code || error.name);
  res.status(500).json({ error: '操作失败，请检查服务和数据库连接' });
};
app.use(onError);
app.listen(port, host, () => {
  console.log('Bruno Web ' + (env.BRUNO_WEB_ORIGIN || origins[1]));
  console.log(
    'MCP http://' +
      host +
      ':' +
      port +
      '/mcp (' +
      (env.BRUNO_MCP_DEBUG === '1'
        ? 'DEBUG: all tools, all workspaces, script source visible'
        : env.BRUNO_MCP_WRITE === '1' ? 'read/write' : 'read-only') +
      (env.BRUNO_MCP_TOKEN ? ', bearer token' : ', no token') +
      ')',
  );
});

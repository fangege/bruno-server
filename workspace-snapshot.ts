import type { Pool, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { z } from 'zod';
import { decodeSnapshot, toOpenCollection } from './opencollection.ts';
import { checkParent } from './batch.ts';
import { create, data, empty, id, Problem, rows, type Item, type Data } from './model.ts';
import { moduleName } from './js-files.ts';
import { seal, mergeSecrets } from './secrets.ts';

const hidden = '<bruno:redacted>';
const credential = /authorization|cookie|token|password|secret|api[-_]?key|app[-_]?key|access[-_]?key/i;
const literal = (s: string) => !!s && !/^(?:(?:Basic|Bearer) )?{{[^{}]+}}$/i.test(s);
type Rows = Data['vars'];
function transform(d: Data, fields: (r: Rows) => Rows, auth: (s: string) => string): Data {
  const copy = { ...d };
  for (const k of ['token', 'password', 'keyValue'] as const) copy[k] = auth(d[k]);
  for (const k of ['params', 'headers', 'form', 'vars'] as const) copy[k] = fields(d[k]);
  if (d.examples)
    copy.examples = d.examples.map((e) => ({ ...e, headers: fields(e.headers), form: fields(e.form) }));
  return copy;
}
function protect(list: Rows) {
  return list.map((r) =>
    r.secret || (credential.test(r.name) && literal(r.value)) ? { ...r, value: hidden } : r,
  );
}

const ref = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const entry = z
  .object({
    id: id.optional(),
    version: id.optional(),
    kind: create.shape.kind,
    name: create.shape.name,
    parent_id: id.nullable().optional(),
    ref: ref.optional(),
    parentRef: ref.optional(),
    data: data.strict().partial(),
  })
  .strict();
const schema = z
  .object({
    format: z.literal('bruno-workspace-v1'),
    workspaceId: id,
    globals: z.object({ version: id, vars: rows }).strict(),
    items: z.array(entry),
    offset: z.literal(0).optional(),
    nextOffset: z.null().optional(),
  })
  .strict();
const decode = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);

function prepare(snapshot: z.infer<typeof schema>) {
  let redacted = 0;
  function clean(list: Rows) {
    return list.map((r) => {
      if (r.value === hidden || r.secret || r.stored || (credential.test(r.name) && literal(r.value))) {
        redacted++;
        return { name: r.name, value: '', enabled: false, secret: !!r.secret };
      }
      return r;
    });
  }
  const sanitize = (s: string) => {
    if (!literal(s)) return s;
    redacted++;
    return '';
  };
  const globals = mergeSecrets(clean(snapshot.globals.vars));
  const ids = new Map<number, number>(),
    refs = new Map<string, number>();
  snapshot.items.forEach((op, i) => {
    if (op.id) {
      if (ids.has(op.id)) throw new Problem('重复的节点 ID');
      ids.set(op.id, i);
    }
    if (op.ref) {
      if (refs.has(op.ref)) throw new Problem('重复的 ref');
      refs.set(op.ref, i);
    }
  });
  const nodes: Item[] = [];
  const done = new Map<number, Item>();
  const pending = new Set<number>();
  function visit(i: number): Item {
    const saved = done.get(i);
    if (saved) return saved;
    if (pending.has(i) || pending.size >= 13) throw new Problem('存在循环引用或目录层级过深');
    pending.add(i);
    const op = snapshot.items[i];
    if (op.parentRef && op.parent_id != null) throw new Problem('不能同时指定 parentRef 和 parent_id');
    const p = op.parentRef ? refs.get(op.parentRef) : op.parent_id ? ids.get(op.parent_id) : null;
    if (p === undefined) throw new Problem('第 ' + (i + 1) + ' 项的父节点不在快照中');
    const parent_id = p === null ? null : visit(p).id;
    const { kind, name } = op;
    checkParent({ kind, parent_id }, nodes);
    const payload = transform(data.parse({ ...empty, ...op.data }), clean, sanitize);
    payload.vars = mergeSecrets(payload.vars);
    if (kind === 'js') {
      if (moduleName(name, payload.body) !== name) throw new Problem('JS 文件需要 .js 后缀');
      if (nodes.some((n) => n.kind === 'js' && n.parent_id === parent_id && n.name === name))
        throw new Problem('同名 JS 文件');
    }
    if (kind !== 'request' && payload.examples?.length) throw new Problem('仅请求支持 Example');
    // These IDs are local ordinals, never database IDs.
    const n = { id: i + 1, version: 1, parent_id, kind, name, data: payload };
    nodes.push(n);
    pending.delete(i);
    done.set(i, n);
    return n;
  }
  snapshot.items.forEach((_, i) => visit(i));
  return { nodes, globals, redacted };
}

export async function workspaceSnapshot(pool: Pool, ws: number, input: unknown) {
  const options = z
    .discriminatedUnion('action', [
      z
        .object({
          action: z.literal('export'),
          format: z.enum(['json', 'opencollection']).optional(),
          offset: z.number().int().nonnegative().default(0),
          limit: id.optional(),
        })
        .strict(),
      z
        .object({
          action: z.literal('import'),
          newWorkspaceName: z.string().trim().min(1).max(100),
          dryRun: z.boolean().default(true),
          snapshot: z.preprocess(decodeSnapshot, schema),
        })
        .strict(),
    ])
    .parse(input);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (options.action === 'export') {
      const [[g]] = await conn.execute<RowDataPacket[]>('SELECT version,vars FROM bruno_globals WHERE id=?', [
        ws,
      ]);
      if (!g) throw new Problem('工作区不存在');
      const { offset, limit } = options;
      if (options.format === 'opencollection' && (offset || limit))
        throw new Problem('原生格式仅支持完整导出');
      const [records] = await conn.query<RowDataPacket[]>(
        'SELECT id,version,parent_id,name,kind,data FROM bruno_nodes LEFT JOIN bruno_order ON node_id=id WHERE workspace_id=? ORDER BY position_index IS NULL,position_index,id LIMIT ? OFFSET ?',
        [ws, limit ? limit + 1 : 4294967295, offset],
      );
      const more = limit !== undefined && records.length > limit;
      if (more) records.pop();
      const items = records.map((r) => ({
        ...r,
        data: transform(data.parse(decode(r.data)), protect, (s) => (literal(s) ? hidden : s)),
      }));
      await conn.commit();
      if (options.format === 'opencollection')
        return toOpenCollection(ws, protect(rows.parse(decode(g.vars))), items as Item[]);
      return {
        format: 'bruno-workspace-v1',
        workspaceId: ws,
        globals: { version: g.version, vars: protect(rows.parse(decode(g.vars))) },
        items,
        offset,
        nextOffset: more ? offset + items.length : null,
      };
    }
    // Only INSERT into a new workspace. No source rows are read or modified during import.
    const { snapshot, newWorkspaceName: name, dryRun } = options;
    const [existing] = await conn.execute<RowDataPacket[]>('SELECT id FROM bruno_workspaces WHERE name=?', [
      name,
    ]);
    if (existing.length) throw new Problem('工作区名称已存在，请指定新名称');
    const { nodes, globals, redacted } = prepare(snapshot);
    const counts = { collection: 0, folder: 0, environment: 0, request: 0, js: 0, examples: 0 };
    for (const n of nodes) {
      counts[n.kind]++;
      counts.examples += n.data.examples?.length ?? 0;
    }
    const summary = { dryRun, name, counts, redacted };
    if (dryRun) {
      await conn.rollback();
      return summary;
    }
    const [created] = await conn.execute<ResultSetHeader>('INSERT INTO bruno_workspaces (name) VALUES (?)', [
      name,
    ]);
    const workspaceId = created.insertId;
    await conn.execute('INSERT INTO bruno_globals (id,vars) VALUES (?,?)', [
      workspaceId,
      JSON.stringify(seal(globals)),
    ]);
    const ids = new Map<number, number>();
    for (const n of nodes) {
      const [r] = await conn.execute<ResultSetHeader>(
        'INSERT INTO bruno_nodes (workspace_id,parent_id,name,kind,data) VALUES (?,?,?,?,?)',
        [
          workspaceId,
          n.parent_id === null ? null : ids.get(n.parent_id)!,
          n.name,
          n.kind,
          JSON.stringify({ ...n.data, vars: seal(n.data.vars) }),
        ],
      );
      ids.set(n.id, r.insertId);
      if (n.kind !== 'environment')
        await conn.execute('INSERT INTO bruno_order (node_id,position_index) VALUES (?,?)', [
          r.insertId,
          n.id,
        ]);
    }
    await conn.commit();
    return { ...summary, workspaceId };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

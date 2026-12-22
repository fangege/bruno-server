import type { Pool, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { isDeepStrictEqual } from 'node:util';
import { batch } from './batch-schema.ts';
import { Problem, data, empty, type Item } from './model.ts';
import { seal, unlock, mergeSecrets } from './secrets.ts';

export function checkParent(v: Pick<Item, 'parent_id' | 'kind'>, list: Item[]) {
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

export class BatchConflict extends Problem {}
export async function applyBatch(pool: Pool, input: unknown, workspaceId: number) {
  const { items, sync, dryRun } = batch.parse(input);
  const conn = await pool.getConnection();
  const results = [];
  const refs = new Map<string, number>();
  const touched = new Set<number>();
  let line = 0;
  try {
    await conn.beginTransaction();
    // Lock the tree in ID order to serialize duplicate checks across concurrent imports.
    const [list] = await conn.query<(RowDataPacket & Item)[]>(
      'SELECT id,parent_id,kind,name,version FROM bruno_nodes WHERE workspace_id=? ORDER BY id' +
        (dryRun ? '' : ' FOR UPDATE'),
      [workspaceId],
    );
    for (const op of items) {
      line++;
      if (refs.has(op.ref)) throw new Problem('重复的 ref');
      if (op.parentRef && op.parent_id) throw new Problem('父级参数重复');
      if (op.parentRef && !refs.has(op.parentRef)) throw new Problem('parentRef 必须指向前面的条目');
      if (op.config && op.kind !== 'request') throw new Problem('仅请求支持 config');
      const explicit = op.id !== undefined;
      if (explicit !== !!op.version || (explicit && !sync))
        throw new Problem('仅同步时可成对提供 id 和 version');
      const target = explicit ? list.find((n) => n.id === op.id) : undefined;
      if (explicit && (!target || target.version !== op.version || op.kind !== target.kind))
        throw new BatchConflict('记录类型或版本已变化');
      const parent_id = op.parentRef ? refs.get(op.parentRef)! : (op.parent_id ?? target?.parent_id ?? null);
      checkParent({ parent_id, kind: op.kind }, list);
      if (target && parent_id !== target.parent_id && op.kind !== 'request')
        throw new Problem('仅请求支持移动');
      const matches = list.filter(
        (n) => n.parent_id === parent_id && n.kind === op.kind && n.name === op.name,
      );
      if (matches.length > 1 || (target && matches.some((n) => n.id !== target.id)))
        throw new BatchConflict('同名条目冲突');
      const old = target ?? matches[0];
      if (old && touched.has(old.id)) throw new Problem('同一条目不能重复出现');
      let action = 'reuse';
      let nodeId = old?.id ?? -line;
      let version = old?.version ?? 1;
      if (!old || sync || op.config?.method) {
        let original = data.parse(empty);
        if (old) {
          const [[stored]] = await conn.execute<RowDataPacket[]>(
            'SELECT data FROM bruno_nodes WHERE workspace_id=? AND id=?',
            [workspaceId, old.id],
          );
          original = data.parse(typeof stored.data === 'string' ? JSON.parse(stored.data) : stored.data);
          original.vars = unlock(original.vars);
        }
        if (old && !sync && op.config?.method !== original.method)
          throw new BatchConflict('同名请求方法不同');
        const vars = [...original.vars];
        for (const row of op.vars ?? []) {
          if (!row.name.trim() || row.stored) throw new Problem('变量必须提供名称和值，不能使用 stored 标记');
          const i = vars.findLastIndex((r) => r.name.trim() === row.name.trim());
          if (i === -1) vars.push(row);
          else vars[i] = vars[i].secret ? { ...row, secret: true } : row;
        }
        const next = data.parse({ ...original, ...op.config, vars: mergeSecrets(vars) });
        if (!old && op.kind === 'request' && !next.url.trim()) throw new Problem('创建请求需要 config.url');
        if (
          old &&
          sync &&
          (!isDeepStrictEqual(original, next) || op.name !== old.name || parent_id !== old.parent_id)
        ) {
          if (!explicit && !dryRun)
            throw new BatchConflict('修改已有条目必须提供 id 和 version，请先 dryRun');
          action = 'update';
          version++;
        } else if (!old) action = 'create';
        if (!dryRun && action !== 'reuse') {
          const encoded = JSON.stringify({ ...next, vars: seal(next.vars) });
          if (old) {
            await conn.execute(
              'UPDATE bruno_nodes SET parent_id=?,name=?,data=?,version=version+1 WHERE workspace_id=? AND id=?',
              [parent_id, op.name, encoded, workspaceId, old.id],
            );
          } else {
            const [r] = await conn.execute<ResultSetHeader>(
              'INSERT INTO bruno_nodes (workspace_id,parent_id,kind,name,data) VALUES (?,?,?,?,?)',
              [workspaceId, parent_id, op.kind, op.name, encoded],
            );
            nodeId = r.insertId;
          }
        }
      }
      if (old) {
        old.parent_id = parent_id;
        old.name = op.name;
      } else
        list.push({ id: nodeId, parent_id, name: op.name, kind: op.kind, version } as RowDataPacket & Item);
      touched.add(nodeId);
      refs.set(op.ref, nodeId);
      results.push({
        ref: op.ref,
        action,
        id: nodeId > 0 ? nodeId : null,
        version: dryRun ? (old?.version ?? null) : version,
      });
    }
    if (dryRun) await conn.rollback();
    else await conn.commit();
    return { dryRun, results };
  } catch (e) {
    await conn.rollback();
    if (e instanceof Problem) e.message = '第 ' + line + ' 项：' + e.message;
    throw e;
  } finally {
    conn.release();
  }
}

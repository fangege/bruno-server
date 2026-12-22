import type { Pool, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { BatchConflict, checkParent } from './batch.ts';
import { empty, Problem, type Item } from './model.ts';

export function moduleName(input: string, body: string) {
  const raw = input.trim();
  const name = raw.endsWith('.js') ? raw : raw + '.js';
  if (name.length > 255 || !name.slice(0, -3).trim() || /[\\/\x00-\x1f]/.test(name))
    throw new Problem('请输入有效的 JS 文件名，不要包含路径');
  if (body.length > 131072) throw new Problem('JS 文件最多 128K 字符');
  return name;
}
export async function saveModule(
  pool: Pool,
  workspace: number,
  input: Pick<Item, 'name' | 'data' | 'parent_id'>,
  previous?: Item,
) {
  const name = moduleName(input.name, input.data.body);
  const data = { ...empty, mode: 'text', body: input.data.body };
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [nodes] = await conn.query<(RowDataPacket & Item)[]>(
      'SELECT id,parent_id,kind,name FROM bruno_nodes WHERE workspace_id=? ORDER BY id FOR UPDATE',
      [workspace],
    );
    checkParent({ kind: 'js', parent_id: input.parent_id }, nodes);
    if (
      nodes.some(
        (n) => n.id !== previous?.id && n.kind === 'js' && n.parent_id === input.parent_id && n.name === name,
      )
    )
      throw new Problem('当前目录有同名 JS 文件');
    const values = [name, input.parent_id, JSON.stringify(data), workspace];
    const [r] = previous
      ? await conn.execute<ResultSetHeader>(
          "UPDATE bruno_nodes SET name=?,parent_id=?,data=?,version=version+1 WHERE workspace_id=? AND id=? AND version=? AND kind='js'",
          [...values, previous.id, previous.version],
        )
      : await conn.execute<ResultSetHeader>(
          "INSERT INTO bruno_nodes(name,parent_id,data,workspace_id,kind) VALUES(?,?,?,?,'js')",
          values,
        );
    if (!r.affectedRows) throw new BatchConflict('文件版本已变化，请刷新后重试');
    await conn.commit();
    return {
      id: previous?.id ?? r.insertId,
      version: (previous?.version ?? 0) + 1,
      kind: 'js',
      name,
      parent_id: input.parent_id,
      data,
    };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

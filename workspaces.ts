import { json, type Express } from 'express';
import type { Pool, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { z } from 'zod';
import { id, Problem } from './model.ts';

export async function migrateWorkspaces(pool: Pool) {
  const [[kind]] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM bruno_nodes LIKE 'kind'");
  if (!kind.Type.includes("'js'")) {
    if (kind.Type !== "enum('collection','folder','request','environment')")
      throw new Error('无法自动升级未知的 bruno_nodes.kind 类型');
    await pool.query(
      "ALTER TABLE bruno_nodes MODIFY kind ENUM('collection','folder','request','environment','js') NOT NULL",
    );
  }
  // Existing node IDs stay intact. Order and history inherit scope through their node FK.
  const [cols] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM bruno_globals LIKE 'id'");
  if (cols[0].Type.startsWith('tinyint'))
    await pool.query('ALTER TABLE bruno_globals MODIFY id INT UNSIGNED NOT NULL');
  const [nodes] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM bruno_nodes LIKE 'workspace_id'");
  if (nodes.length) return;
  try {
    await pool.query(`ALTER TABLE bruno_nodes
 ADD workspace_id INT UNSIGNED NOT NULL DEFAULT 1,
 ADD INDEX workspace_tree (workspace_id,parent_id),
 ADD FOREIGN KEY (workspace_id) REFERENCES bruno_workspaces(id) ON DELETE CASCADE`);
  } catch (error) {
    // Another replica may have finished this atomic ALTER after our schema check.
    if ((error as { code?: string }).code !== 'ER_DUP_FIELDNAME') throw error;
  }
}

const name = z.string().trim().min(1).max(100);
const change = z.object({ name, version: id });
export function mountWorkspaces(app: Express, pool: Pool) {
  app.use('/api/workspaces', json({ limit: '8kb' }));
  app.get('/api/workspaces', async (_, res) => {
    const [rows] = await pool.query('SELECT id,name,version FROM bruno_workspaces ORDER BY id');
    res.json(rows);
  });
  app.post('/api/workspaces', async (req, res) => {
    const input = z.object({ name }).parse(req.body);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [r] = await conn.execute<ResultSetHeader>('INSERT INTO bruno_workspaces (name) VALUES (?)', [
        input.name,
      ]);
      await conn.execute("INSERT INTO bruno_globals (id,vars) VALUES (?,'[]')", [r.insertId]);
      await conn.commit();
      res.status(201).json({ ...input, id: r.insertId, version: 1 });
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  });
  app.put('/api/workspaces/:id', async (req, res) => {
    const key = id.parse(Number(req.params.id));
    const v = change.parse(req.body);
    const [r] = await pool.execute<ResultSetHeader>(
      'UPDATE bruno_workspaces SET name=?,version=version+1 WHERE id=? AND version=?',
      [v.name, key, v.version],
    );
    if (!r.affectedRows) return res.status(409).json({ error: '工作区已变更，请重新打开列表' });
    res.json({ id: key, name: v.name, version: v.version + 1 });
  });
  app.delete('/api/workspaces/:id', async (req, res) => {
    const key = id.parse(Number(req.params.id));
    if (key === 1) throw new Problem('默认工作区不能删除');
    const v = change.parse(req.body);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [r] = await conn.execute<ResultSetHeader>(
        'DELETE FROM bruno_workspaces WHERE id=? AND version=? AND BINARY name=?',
        [key, v.version, v.name],
      );
      if (!r.affectedRows) throw new Problem('请核对工作区名称和版本');
      await conn.execute('DELETE FROM bruno_globals WHERE id=?', [key]);
      await conn.commit();
      res.json({ ok: true });
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  });
  app.use('/api', async (req, res, next) => {
    const raw = req.get('X-Workspace-Id') ?? '1';
    if (!/^[1-9]\d{0,9}$/.test(raw)) throw new Problem('工作区 ID 无效');
    const workspaceId = id.parse(Number(raw));
    const [found] = await pool.execute<RowDataPacket[]>('SELECT id FROM bruno_workspaces WHERE id=?', [
      workspaceId,
    ]);
    if (!found.length) return res.status(404).json({ error: '工作区已删除或不存在，请切换工作区' });
    res.locals.workspaceId = workspaceId;
    next();
  });
}

import type { Express } from 'express';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { id } from './model.ts';
const count = z.number().int().nonnegative();
const report = z.object({
  collectionId: id,
  environmentId: count,
  total: count,
  passed: count,
  failed: count,
  skipped: count,
  durationMs: count,
  results: z.array(
    z.object({
      requestId: id,
      version: id,
      exampleId: z.uuid().optional(),
      status: count.optional(),
      duration: count.optional(),
      passed: z.boolean(),
      assertions: count.optional(),
      failedAssertions: z.array(id).optional(),
      failures: z
        .array(
          z.object({
            nodeId: id,
            stage: z.enum(['preRequest', 'postResponse', 'tests']),
            example: z.boolean(),
            assertion: id.optional(),
          }),
        )
        .optional(),
      error: z
        .enum([
          'http_status',
          'assertion_failed',
          'pre_script',
          'post_script',
          'version_conflict',
          'origin_denied',
          'cancelled',
          'send_failed',
        ])
        .optional(),
    }),
  ),
});
export type Report = z.infer<typeof report>;
export function mountReports(app: Express, pool: Pool) {
  app.post('/api/test-runs', async (req, res) => {
    const { runId, ...body } = report.extend({ runId: z.uuid() }).parse(req.body);
    await pool.execute('INSERT INTO bruno_test_runs(id,workspace_id,report) VALUES(?,?,?)', [
      runId,
      res.locals.workspaceId,
      JSON.stringify(body),
    ]);
    res.status(201).json({ runId });
  });
  app.get('/api/test-runs/:id', async (req, res) => {
    const [[row]] = await pool.execute<RowDataPacket[]>(
      'SELECT report,created_at FROM bruno_test_runs WHERE workspace_id=? AND id=?',
      [res.locals.workspaceId, z.uuid().parse(req.params.id)],
    );
    if (!row) return res.status(404).json({ error: '找不到测试报告' });
    res.json({
      ...report.parse(typeof row.report === 'string' ? JSON.parse(row.report) : row.report),
      runId: req.params.id,
      createdAt: row.created_at,
    });
  });
  app.get('/api/test-runs', async (req, res) => {
    const [rows] = await pool.execute<RowDataPacket[]>(
      "SELECT id AS runId,created_at AS createdAt,JSON_EXTRACT(report,'$.collectionId') AS collectionId,JSON_EXTRACT(report,'$.environmentId') AS environmentId,JSON_EXTRACT(report,'$.total') AS total,JSON_EXTRACT(report,'$.passed') AS passed,JSON_EXTRACT(report,'$.failed') AS failed,JSON_EXTRACT(report,'$.skipped') AS skipped FROM bruno_test_runs WHERE workspace_id=? ORDER BY created_at DESC,id DESC LIMIT 100",
      [res.locals.workspaceId],
    );
    res.json(rows);
  });
}

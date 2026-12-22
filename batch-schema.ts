import { z } from 'zod';
import { data, id, save, rows } from './model.ts';
const reference = z
  .string()
  .regex(/^{{[^{}]+}}$/)
  .describe('仅允许变量引用，如 {{token}}');
export const config = data
  .pick({ method: true, url: true, params: true, headers: true, mode: true, body: true })
  .partial()
  .extend({
    form: rows.optional(),
    auth: data.shape.auth.unwrap().optional(),
    keyLocation: data.shape.keyLocation.unwrap().optional(),
    keyName: z.string().optional(),
    username: z.string().optional(),
    token: reference.optional(),
    password: reference.optional(),
    keyValue: reference.optional(),
  })
  .strict();

const ref = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const batchInput = {
  dryRun: z.boolean().default(false),
  items: z
    .array(
      z
        .object({
          ref,
          kind: z.enum(['collection', 'folder', 'request', 'environment']),
          name: save.shape.name,
          parent_id: id.optional(),
          parentRef: ref.optional(),
          id: id.optional(),
          version: id.optional(),
          config: config.optional(),
          vars: rows.optional(),
        })
        .strict(),
    )
    .min(1)
    .max(100),
};
export const batch = z.object({ ...batchInput, sync: z.boolean() });
export const testCase = z
  .object({
    requestId: id,
    version: id,
    environmentId: z.number().int().nonnegative().default(0),
    expectedStatus: z.number().int().min(100).max(599).optional(),
    expectedCode: z.union([z.string().max(128), z.number()]).optional(),
    maxMs: z.number().int().positive().optional(),
  })
  .strict();

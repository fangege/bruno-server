import { z } from 'zod';
export const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export const rows = z
  .array(
    z.object({
      name: z.string(),
      value: z.string(),
      enabled: z.boolean(),
      secret: z.boolean().optional(),
      stored: z.boolean().optional(),
    }),
  )
  .max(500);
export const data = z.object({
  method: z.enum(methods),
  url: z.string(),
  params: rows,
  headers: rows,
  vars: rows,
  body: z.string(),
  ignored: z.boolean().optional(),
  preRequest: z.string().max(65536).default(''),
  postResponse: z.string().max(65536).default(''),
  tests: z.string().max(65536).default(''),
  mode: z.enum(['none', 'json', 'text', 'form', 'multipart']),
  token: z.string(),
  form: rows.default([]),
  auth: z.enum(['none', 'bearer', 'basic', 'key']).default('bearer'),
  username: z.string().default(''),
  password: z.string().default(''),
  keyName: z.string().default('X-API-Key'),
  keyValue: z.string().default(''),
  keyLocation: z.enum(['header', 'query']).default('header'),
});
export const empty = {
  method: 'GET',
  url: '',
  params: [],
  headers: [],
  vars: [],
  body: '',
  preRequest: '',
  postResponse: '',
  tests: '',
  mode: 'none',
  token: '',
  form: [],
  auth: 'bearer',
  username: '',
  password: '',
  keyName: 'X-API-Key',
  keyValue: '',
  keyLocation: 'header',
} satisfies Data;
export const id = z.number().int().positive();
export const save = z.object({ name: z.string().trim().min(1).max(255), data });
export const create = save.extend({
  parent_id: id.nullable(),
  kind: z.enum(['collection', 'folder', 'request', 'environment', 'js']),
});
export type Data = z.infer<typeof data>;
export type Item = z.infer<typeof create> & { id: number; version: number };
export type HistoryEntry = {
  id: number;
  request_id: number;
  method: string;
  status: number;
  duration: number;
  created_at: string;
};
export class Problem extends Error {
  status = 400;
}

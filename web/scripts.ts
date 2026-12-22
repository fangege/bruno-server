import { moduleFiles, parentsFor } from '../variables.ts';
import { z } from 'zod';
import { methods, type Data, type Item } from '../model.ts';
import type { Result } from './editor.tsx';

export const output = z.object({
  results: z
    .array(z.object({ name: z.string(), passed: z.boolean(), error: z.string().optional() }))
    .max(200),
  logs: z.array(z.string()).max(50),
  changes: z.object({
    url: z.string().optional(),
    method: z.enum(methods).optional(),
    body: z.string().optional(),
    mode: z.enum(['text', 'json']).optional(),
    headers: z.record(z.string(), z.string().nullable()).optional(),
  }),
  edits: z
    .array(z.object({ name: z.string().trim().min(1).max(255), value: z.unknown().optional() }))
    .max(200),
});
export const stages = ['preRequest', 'postResponse', 'tests'] as const;
export type Stage = (typeof stages)[number];
export function sourceLabel(n: Item) {
  return '[' + (n.kind === 'collection' ? '集合' : n.kind === 'folder' ? '文件夹' : '请求') + '] ' + n.name;
}
export function executionOrder(chain: Item[], stage: Stage) {
  const entries = chain.filter((n) => n.data[stage]?.trim());
  return stage === 'postResponse' ? entries.reverse() : entries;
}
export type Report = {
  results: (z.infer<typeof output>['results'][number] & { origin: string })[];
  logs: string[];
  errors: string[];
};
export type Runtime = Map<string, unknown>;
export function runtimeRows(vars: Runtime) {
  return Array.from(vars, ([name, v]) => ({
    name,
    value: typeof v === 'string' ? v : JSON.stringify(v),
    enabled: true,
  }));
}
function dictionary(rows: Data['vars']) {
  const vars = new Map<string, string>();
  for (const r of rows)
    if (r.enabled && r.name.trim()) {
      if (r.secret || r.stored) vars.delete(r.name.trim());
      else vars.set(r.name.trim(), r.value);
    }
  return Object.fromEntries(vars);
}
async function run(input: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = new Worker('/script-worker.js', { type: 'module' });
  let timer: number;
  let stop: () => void;
  try {
    return await new Promise<z.infer<typeof output>>((resolve, reject) => {
      stop = () => reject(Error('已取消'));
      signal.addEventListener('abort', stop, { once: true });
      timer = window.setTimeout(() => reject(Error('脚本超时')), 5000);
      worker.onerror = () => reject(Error('脚本引擎加载失败'));
      worker.onmessage = ({ data }) => {
        if (data?.error !== undefined) return reject(Error(String(data.error)));
        const parsed = output.safeParse(data);
        if (!parsed.success) return reject(Error('脚本输出无效，请检查请求参数及变量'));
        resolve(parsed.data);
      };
      worker.postMessage(input);
    });
  } finally {
    clearTimeout(timer!);
    signal.removeEventListener('abort', stop!);
    worker.terminate();
  }
}

export class ScriptRun {
  data: Data;
  vars: Runtime;
  failures: { nodeId: number; stage: Stage; example: boolean; assertion?: number }[] = [];
  report: Report = { results: [], logs: [], errors: [] };
  layers: Data['vars'][];
  environment: Data['vars'];
  signal: AbortSignal;
  chain: Item[];
  executor: typeof run = run;
  example?: { name: string; tests?: string };
  items: Item[];
  files: ReturnType<typeof moduleFiles>;
  constructor(
    chain: Item[],
    data: Data,
    layers: Data['vars'][],
    environment: Data['vars'],
    runtime: Runtime,
    signal: AbortSignal,
    items: Item[],
    files: ReturnType<typeof moduleFiles>,
  ) {
    this.items = items;
    this.files = files;
    this.chain = chain;
    this.data = data;
    this.layers = layers;
    this.environment = environment;
    this.vars = new Map(runtime);
    this.signal = signal;
  }
  async phase(stage: Stage, response?: Result) {
    for (const n of executionOrder(this.chain, stage)) {
      if (this.signal.aborted) return;
      await this.execute(stage, n, response);
    }
    if (stage === 'tests' && this.example?.tests?.trim() && !this.signal.aborted) {
      const request = this.chain.find((n) => n.kind === 'request')!;
      await this.execute(
        stage,
        { ...request, data: { ...request.data, tests: this.example.tests } },
        response,
        '[Example] ' + this.example.name,
      );
    }
  }
  private async execute(stage: Stage, node: Item, response?: Result, label?: string) {
    const origin = (label ?? sourceLabel(node)) + ' · ' + stage;
    const location = { stage, nodeId: node.id, example: !!label };
    const source = node.data[stage];
    const d = this.data;
    try {
      const out = await this.executor(
        {
          source,
          files: this.files,
          directory: parentsFor(this.items, node.kind === 'request' ? node.parent_id : node.id)
            .slice(1)
            .map((n) => n.name),
          response: response && {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
            duration: response.duration,
            body: response.body,
          },
          request: {
            url: d.url,
            method: d.method,
            body: d.body,
            vars: dictionary(d.vars),
            headers: Object.fromEntries(
              d.headers.filter((h) => h.enabled).map((h) => [h.name.toLowerCase(), h.value]),
            ),
          },
          variables: dictionary([...this.layers.flat(), ...d.vars]),
          environment: dictionary(this.environment),
          globals: dictionary(this.layers[0]),
          runtime: Object.fromEntries(this.vars),
        },
        this.signal,
      );
      const next = new Map(this.vars);
      for (const { name, value } of out.edits) {
        if (value === undefined) next.delete(name);
        else next.set(name, value);
      }
      if (next.size > 200 || JSON.stringify([...next]).length > 131072)
        throw Error('运行时变量超过 200 项或 128K 字符');
      this.vars = next;
      out.results.forEach((r, i) => {
        if (!r.passed) this.failures.push({ ...location, assertion: i + 1 });
      });
      this.report.results.push(...out.results.map((t) => ({ ...t, origin })));
      this.report.logs.push(...out.logs.map((line) => origin + ' · ' + line));
      if (stage === 'preRequest') {
        const { headers = {}, ...changes } = out.changes;
        const rows = d.headers.filter((h) => !Object.hasOwn(headers, h.name.toLowerCase()));
        for (const [name, value] of Object.entries(headers))
          if (value !== null) rows.push({ name, value, enabled: true });
        const overrideAuth = Object.hasOwn(headers, 'authorization') && ['basic', 'bearer'].includes(d.auth);
        this.data = { ...d, ...changes, headers: rows, auth: overrideAuth ? 'none' : d.auth };
      }
    } catch (e) {
      this.failures.push(location);
      const message = origin + ' · ' + (e as Error).message;
      if (stage === 'preRequest') throw Error(message + '（未发送）');
      this.report.errors.push(message);
    }
  }
  payload() {
    // Runtime values override request variables only on the transient send payload.
    return {
      ...this.data,
      examples: undefined,
      vars: [...this.data.vars.filter((v) => !this.vars.has(v.name.trim())), ...runtimeRows(this.vars)],
    };
  }
}

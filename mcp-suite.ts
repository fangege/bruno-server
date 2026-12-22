import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { type Item, type Example, type Data } from './model.ts';
import { ScriptRun, output, type Runtime } from './web/scripts.ts';
import { moduleFiles, moduleVersions, parentsFor, layersFor, hasScripts } from './variables.ts';
import type { Report } from './test-reports.ts';

export class ToolError extends Error {}
export type Api = <T>(
  workspaceId: number,
  path: string,
  method?: string,
  body?: unknown,
  signal?: AbortSignal,
) => Promise<T>;
type Step = { node: Item; example?: Example };
type Options = {
  requestId?: number;
  version?: number;
  exampleId?: string;
  folderId?: number;
  collectionId?: number;
  environmentId: number;
  workspaceId: number;
  stopOnFailure: boolean;
  allExamples?: boolean;
  runId?: string;
};
const workerUrl = new URL('./build/node-worker.mjs', import.meta.url);
let active = 0;
async function executeGuest(input: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  if (active >= 8) throw Error('worker capacity');
  const worker = new Worker(workerUrl, {
    workerData: input,
    env: {},
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 128 },
  });
  active++;
  let timer: NodeJS.Timeout;
  let stop: () => void;
  try {
    return await new Promise<ReturnType<typeof output.parse>>((resolve, reject) => {
      stop = () => reject(Error('script stopped'));
      timer = setTimeout(stop, 5000);
      signal.addEventListener('abort', stop, { once: true });
      worker.once('message', (value) => {
        const parsed = output.safeParse(value);
        if (value?.error !== undefined || !parsed.success) return stop();
        resolve(parsed.data);
      });
      worker.once('error', stop);
      worker.once('exit', stop);
    });
  } finally {
    clearTimeout(timer!);
    signal.removeEventListener('abort', stop!);
    await worker.terminate();
    active--;
  }
}

export async function suite(
  api: Api,
  opts: Options,
  signal: AbortSignal,
  grants: { workspaces: Set<number>; scopes: Set<string>; runs: Set<string> },
  origin: string,
) {
  const ws = opts.workspaceId;
  const list = await api<Item[]>(ws, 'tree');
  const find = (id: number) => {
    const n = list.find((x) => x.id === id);
    if (!n) throw new ToolError('节点不存在或不在此工作区');
    return n;
  };
  const steps: Step[] = [];
  function add(node: Item, exampleId?: string, all = false) {
    if (node.kind !== 'request') throw new ToolError('请选择请求');
    const samples = node.data.examples ?? [];
    if (exampleId) {
      const example = samples.find((e) => e.id === exampleId);
      if (!example) throw new ToolError('指定示例不存在');
      steps.push({ node, example });
    } else if (all && samples.length) {
      for (const example of samples) steps.push({ node, example });
    } else steps.push({ node });
  }
  let envId = opts.environmentId;
  let expectedCollection: number | undefined;
  if (opts.runId) {
    const previous = await api<Report>(ws, 'test-runs/' + opts.runId);
    envId = previous.environmentId;
    expectedCollection = previous.collectionId;
    for (const item of previous.results)
      if (!item.passed) {
        const n = find(item.requestId);
        if (n.version !== item.version) throw new ToolError('失败用例已修改，请重新选择版本');
        add(n, item.exampleId);
      }
  } else {
    const n = find((opts.requestId ?? opts.folderId ?? opts.collectionId)!);
    if (n.version !== opts.version) throw new ToolError('版本冲突，请重新读取');
    if (opts.requestId) {
      if (opts.allExamples && !n.data.examples?.length) throw new ToolError('请求没有示例');
      add(n, opts.exampleId, opts.allExamples);
    } else {
      if (n.kind !== (opts.folderId ? 'folder' : 'collection')) throw new ToolError('执行目标类型错误');
      function walk(parent: Item) {
        for (const child of list)
          if (child.parent_id === parent.id && !child.data.ignored) {
            if (child.kind === 'folder') walk(child);
            if (child.kind === 'request') add(child, undefined, opts.allExamples);
          }
      }
      if (!n.data.ignored) walk(n);
    }
  }
  if (!steps.length) throw new ToolError('没有可执行用例');
  const collectionId = parentsFor(list, steps[0].node.parent_id)[0].id;
  if (expectedCollection && expectedCollection !== collectionId) throw new ToolError('用例所属集合已变化');
  const environment = envId ? find(envId) : undefined;
  if (environment && (environment.kind !== 'environment' || environment.parent_id !== collectionId))
    throw new ToolError('环境不属于目标集合');
  const scoped = grants.workspaces.has(ws) || grants.scopes.has([ws, collectionId, envId].join(':'));
  // Validate every step before sending any request.
  for (const { node, example } of steps) {
    const parents = parentsFor(list, node.parent_id);
    if (parents[0].id !== collectionId || [...parents, node].some((n) => n.data.ignored))
      throw new ToolError('包含跨集合或已忽略的请求');
    if (
      !scoped &&
      (example || [...parents, node].some(hasScripts) || !grants.runs.has([node.id, node.version, envId].join(':')))
    )
      throw new ToolError('集合、环境、脚本或示例未获执行授权，本批次未发送');
  }
  if (scoped && !existsSync(workerUrl))
    throw new ToolError('未构建脚本引擎，请在 MCP 运行目录执行 npm run build');
  const globals = await api<{ vars: Data['vars']; version: number }>(ws, 'globals');
  const files = moduleFiles(list, collectionId);
  const session = randomUUID();
  const runId = randomUUID(),
    start = Date.now();
  const results: Report['results'] = [];
  let vars: Runtime = new Map();
  for (const { node, example } of steps) {
    if (signal.aborted) break;
    const result: Report['results'][number] = {
      requestId: node.id,
      version: node.version,
      exampleId: example?.id,
      passed: false,
    };
    results.push(result);
    const parents = parentsFor(list, node.parent_id);
    const data = example
      ? { ...node.data, headers: example.headers, mode: example.mode, body: example.body, form: example.form }
      : node.data;
    const chain = [...parents, node];
    const run = new ScriptRun(
      chain,
      data,
      layersFor(list, node, envId || null, globals.vars),
      environment?.data.vars ?? [],
      vars,
      signal,
      list,
      files,
    );
    run.executor = executeGuest;
    run.example = example;
    let phase: 'pre_script' | 'send_failed' | 'post_script' = 'pre_script';
    try {
      await run.phase('preRequest');
      signal.throwIfAborted();
      phase = 'send_failed';
      const response = await api<NonNullable<Parameters<ScriptRun['phase']>[1]>>(
        ws,
        'test-send',
        'POST',
        {
          requestId: node.id,
          expectedVersion: node.version,
          expectedOrigin: origin,
          environmentId: envId || null,
          expectedEnvironmentVersion: environment?.version,
          expectedGlobalsVersion: globals.version,
          expectedParents: parents.map(({ id, version }) => ({ id, version })),
          expectedModules: moduleVersions(files),
          data: run.payload(),
          session,
        },
        signal,
      );
      result.status = response.status;
      result.duration = response.duration;
      phase = 'post_script';
      await run.phase('postResponse', response);
      await run.phase('tests', response);
      signal.throwIfAborted();
      vars = run.vars;
      result.assertions = run.report.results.length;
      result.failedAssertions = run.report.results.flatMap((t, i) => (t.passed ? [] : [i + 1]));
      if (run.report.errors.length) result.error = 'post_script';
      else if (result.failedAssertions.length) result.error = 'assertion_failed';
      else if (!result.assertions && (response.status < 200 || response.status >= 300))
        result.error = 'http_status';
      else result.passed = true;
    } catch (e) {
      result.error = signal.aborted
        ? 'cancelled'
        : e instanceof ToolError && e.message.includes('409')
          ? 'version_conflict'
          : e instanceof ToolError && e.message.includes('403')
            ? 'origin_denied'
            : phase;
    }
    if (run.failures.length) result.failures = run.failures;
    if (
      (!result.passed && opts.stopOnFailure) ||
      result.error === 'version_conflict' ||
      result.error === 'origin_denied'
    )
      break;
  }
  const passed = results.filter((t) => t.passed).length;
  const report = {
    runId,
    collectionId,
    environmentId: envId,
    total: steps.length,
    passed,
    failed: results.length - passed,
    skipped: steps.length - results.length,
    durationMs: Date.now() - start,
    results,
  };
  try {
    await api(ws, 'test-runs', 'POST', report);
  } catch {
    return { ...report, warning: '报告未确认写入，勿自动重发请求' };
  }
  return report;
}

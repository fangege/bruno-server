import { parser } from '@lezer/javascript';
import { posix } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { Problem, id, rows, type Item, type Data } from './model.ts';

const format = 'bruno-opencollection-v1';
const splitTests = '\n// --- bruno-web:example ---\n';
const types = { preRequest: 'before-request', postResponse: 'after-response', tests: 'tests' } as const;
const modes = { json: 'json', text: 'text', form: 'form-urlencoded', multipart: 'multipart-form' } as const;
const invalid = /[<>:"\\|?*\x00-\x1f]/;
const reserved = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;
function safe(s: string) {
  return (
    !!s &&
    !invalid.test(s) &&
    !reserved.test(s) &&
    !s.startsWith('.') &&
    !/[. ]$/.test(s) &&
    s.toLowerCase() !== 'node_modules'
  );
}
export function validatePaths(files: { path: string }[]) {
  const seen = new Set<string>();
  for (const { path } of files) {
    const key = path.toLowerCase();
    if (!path.split('/').every(safe) || seen.has(key) || !/\.(yml|js)$/.test(path))
      throw new Problem('文件路径非法或重复');
    seen.add(key);
  }
}
function nativeRows(list: Data['vars'], type?: string) {
  return list.map(({ name, value, enabled, secret }) => ({
    name,
    value: secret ? '' : value,
    ...(type ? { type } : {}),
    ...(!enabled || value === '<bruno:redacted>' ? { disabled: true } : {}),
    ...(secret ? { secret: true } : {}),
  }));
}
const alias = 'var exports = module.exports; // bruno-web\n';
function convertCode(code: string, dir: string, reverse = false) {
  // CLI resolves script imports from the collection root. Only rewrite static calls.
  let out = '',
    start = 0;
  parser.parse(code).iterate({
    enter(n) {
      if (n.name !== 'CallExpression') return;
      const fn = n.node.firstChild,
        arg = n.node.lastChild?.getChild('String');
      if (!fn || fn.name !== 'VariableName' || code.slice(fn.from, fn.to) !== 'require' || !arg) return;
      const path = code.slice(arg.from + 1, arg.to - 1);
      if (!/^(\.{0,2})\//.test(path) || /['"\\]/.test(path)) return;
      const rel = posix.normalize(path.startsWith('/') ? path.slice(1) : posix.join(dir, path));
      if (rel === '..' || rel.startsWith('../')) throw new Problem('JS 路径不能越出集合');
      const value = reverse ? '/' + rel : './' + rel + (rel.endsWith('.js') ? '' : '.js');
      if (value.includes(code[arg.from])) throw new Problem('模块路径含有冲突的引号');
      out += code.slice(start, arg.from + 1) + value;
      start = arg.to - 1;
    },
  });
  return out + code.slice(start);
}
function runtime(d: Data, dir: string) {
  const scripts = Object.entries(types).flatMap(([key, type]) => {
    const code = d[key as keyof typeof types];
    return code ? [{ type, code: convertCode(code, dir) }] : [];
  });
  return { variables: nativeRows(d.vars), scripts };
}
function auth(d: Data) {
  switch (d.auth) {
    case 'basic':
      return { type: 'basic', username: d.username, password: d.password };
    case 'bearer':
      return d.token ? { type: 'bearer', token: d.token } : undefined;
    case 'key':
      return { type: 'apikey', key: d.keyName, value: d.keyValue, placement: d.keyLocation };
    default:
      return undefined;
  }
}
function queryUrl(url: string, params: Data['params']) {
  const enc = (s: string) =>
    s
      .split(/({{[^{}]+}})/)
      .map((v, i) => (i % 2 ? v : encodeURIComponent(v)))
      .join('');
  const query = params
    .filter((p) => p.enabled && p.name && p.value !== '<bruno:redacted>')
    .map((p) => enc(p.name) + '=' + enc(p.value))
    .join('&');
  return query ? url.replace(/^[^#]*/, (base) => base + (base.includes('?') ? '&' : '?') + query) : url;
}

export function toOpenCollection(workspaceId: number, globals: Data['vars'], items: Item[]) {
  const files: { path: string; content: string }[] = [];
  const put = (path: string, obj: unknown) =>
    files.push({
      path,
      content: typeof obj === 'string' ? obj : stringify(obj, { lineWidth: 0, aliasDuplicateObjects: false }),
    });
  const used = new Set(['environments', 'workspace.yml']);
  function unique(dir: string, name: string, ext = '') {
    let base = name
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/[. ]+$/, '')
      .slice(0, 90);
    if (!safe(base)) base = '_' + base.trimEnd().replace(/\.+$/, '');
    let path = dir + base + ext;
    for (let n = 2; used.has(path.toLowerCase()); n++) path = dir + base + '-' + n + ext;
    used.add(path.toLowerCase());
    return path;
  }
  const children = new Map<number | null, Item[]>();
  for (const n of items) {
    if (!children.has(n.parent_id)) children.set(n.parent_id, []);
    children.get(n.parent_id)!.push(n);
  }
  const collections: { name: string; path: string }[] = [];
  const skipped: unknown[] = [];
  function skip(n: Item, parentRef?: string) {
    skipped.push({ kind: n.kind, name: n.name, ref: 'n' + n.id, parentRef, data: n.data });
    for (const child of children.get(n.id) ?? []) skip(child, 'n' + n.id);
  }
  function visit(parent: number | null, dir: string) {
    let seq = 0;
    for (const n of children.get(parent) ?? []) {
      const { name, kind, data: d } = n;
      if (d.ignored) {
        skip(n, parent === null ? undefined : 'n' + parent);
        continue;
      }
      if (kind === 'collection' || kind === 'folder') {
        const path = unique(dir, name);
        const root = kind === 'collection';
        if (root) collections.push({ name, path });
        for (const key of ['environments', 'opencollection.yml', 'folder.yml'])
          used.add((path + '/' + key).toLowerCase());
        put(path + (root ? '/opencollection.yml' : '/folder.yml'), {
          ...(root ? { opencollection: '1.0.0' } : {}),
          info: root ? { name } : { name, type: 'folder', seq: ++seq },
          request: runtime(d, path.split('/').slice(1).join('/')),
          'x-web': { ref: 'n' + n.id },
        });
        visit(n.id, path + '/');
      } else if (kind === 'environment') {
        put(unique(dir + 'environments/', name, '.yml'), { name, variables: nativeRows(d.vars) });
      } else if (kind === 'js') {
        const path = unique(dir, name.slice(0, -3), '.js');
        if (path !== dir + name) throw new Problem('JS 文件名不兼容或重复，请先重命名');
        put(path, (/\bexports\b/.test(d.body) ? alias : '') + d.body);
      } else {
        for (const e of d.examples?.length ? d.examples : [undefined]) {
          const v = e ?? d;
          const title = e ? name + ' · ' + e.name : name;
          const body =
            v.mode === 'none'
              ? undefined
              : {
                  type: modes[v.mode],
                  data:
                    v.mode === 'form' || v.mode === 'multipart'
                      ? nativeRows(v.form, v.mode === 'multipart' ? 'text' : undefined)
                      : v.body,
                };
          const info = { name: title, type: 'http', seq: ++seq };
          const http = {
            method: d.method,
            url: queryUrl(d.url, d.params),
            headers: nativeRows(v.headers),
            auth: auth(d),
            body,
          };
          const extra = {
            ...(d.params.length ? { url: d.url, params: d.params } : {}),
            ...(e
              ? {
                  group: 'g' + n.id,
                  name,
                  id: e.id,
                  description: e.description,
                  base: { headers: d.headers, body: d.body, mode: d.mode, form: d.form },
                }
              : {}),
          };
          put(unique(dir, title, '.yml'), {
            info,
            http,
            runtime: runtime(
              { ...d, tests: e ? d.tests + splitTests + (e.tests ?? '') : d.tests },
              dir.split('/').slice(1).join('/'),
            ),
            settings: { followRedirects: false },
            'x-web': extra,
          });
        }
      }
    }
  }
  visit(null, '');
  put('workspace.yml', { name: 'Bruno Web ' + workspaceId, collections, 'x-web': { workspaceId, skipped } });
  put('environments/Global.yml', { name: 'Global', variables: nativeRows(globals) });
  validatePaths(files);
  return { format, workspaceId, files };
}

const bundle = z
  .object({
    format: z.literal(format),
    workspaceId: id,
    files: z.array(z.object({ path: z.string(), content: z.string() }).strict()),
  })
  .strict();
const pairs = z
  .array(
    z
      .object({
        name: z.string(),
        value: z.union([z.string(), z.boolean(), z.number()]).default(''),
        disabled: z.boolean().optional(),
        secret: z.boolean().optional(),
        type: z.enum(['text', 'query']).optional(),
        description: z.string().optional(),
      })
      .strict(),
  )
  .default([])
  .transform((list) =>
    list.map((r) => ({
      name: r.name,
      value: String(r.value),
      enabled: !r.disabled,
      ...(r.secret ? { secret: true } : {}),
    })),
  );
const scripts = z
  .object({
    variables: pairs,
    scripts: z
      .array(
        z.object({ type: z.enum(['before-request', 'after-response', 'tests']), code: z.string() }).strict(),
      )
      .default([]),
  })
  .strict()
  .prefault({})
  .transform(({ variables, scripts }) => {
    const out = { vars: variables, preRequest: '', postResponse: '', tests: '' };
    for (const [key, type] of Object.entries(types)) {
      out[key as keyof typeof types] = convertCode(
        scripts
          .filter((s) => s.type === type)
          .map((s) => s.code)
          .join('\n'),
        '',
        true,
      );
    }
    return out;
  });
const authentication = z
  .union([
    z.literal('none'),
    z.object({ type: z.literal('basic'), username: z.string(), password: z.string() }).strict(),
    z.object({ type: z.literal('bearer'), token: z.string() }).strict(),
    z
      .object({
        type: z.literal('apikey'),
        key: z.string(),
        value: z.string(),
        placement: z.enum(['header', 'query']),
      })
      .strict(),
  ])
  .default('none')
  .transform((a) => {
    if (a === 'none') return { auth: 'none' as const };
    if (a.type === 'apikey')
      return { auth: 'key' as const, keyName: a.key, keyValue: a.value, keyLocation: a.placement };
    const { type, ...rest } = a;
    return { auth: type, ...rest };
  });
const info = z.object({ name: z.string(), seq: z.number().optional() });
const env = z.object({ name: z.string(), variables: pairs }).strict();
const container = z
  .object({
    info: info.extend({ type: z.literal('folder').optional() }).strict(),
    opencollection: z.literal('1.0.0').optional(),
    request: scripts,
    'x-web': z.object({ ref: z.string() }).strict().optional(),
  })
  .strict();
const request = z
  .object({
    info: info.extend({ type: z.literal('http') }).strict(),
    http: z
      .object({
        method: z.string(),
        url: z.string(),
        auth: authentication,
        headers: pairs,
        params: pairs,
        body: z
          .union([
            z.object({ type: z.enum(['json', 'text']), data: z.string() }).strict(),
            z.object({ type: z.enum(['form-urlencoded', 'multipart-form']), data: pairs }).strict(),
          ])
          .optional(),
      })
      .strict(),
    runtime: scripts,
    settings: z
      .object({ followRedirects: z.literal(false).optional() })
      .strict()
      .optional(),
    'x-web': z
      .object({
        url: z.string().optional(),
        params: rows.optional(),
        group: z.string().optional(),
        name: z.string().optional(),
        id: z.uuid().optional(),
        description: z.string().optional(),
        base: z.object({ headers: rows, body: z.string(), mode: z.string(), form: rows }).strict().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

function read(content: string) {
  return parse(content, { maxAliasCount: 0, logLevel: 'error', schema: 'core' });
}
type NodeInput = {
  ref: string;
  parentRef?: string;
  kind: string;
  name: string;
  data: Record<string, unknown>;
  seq?: number;
};
export function decodeSnapshot(input: unknown) {
  if ((input as { format?: string })?.format !== format) return input;
  const { files, workspaceId } = bundle.parse(input);
  validatePaths(files);
  const items: NodeInput[] = [];
  const dirs = new Map<string, string>();
  const groups = new Map<string, { signature: string; node: NodeInput; examples: { seq?: number }[] }>();
  const roots = new Map<string, number>();
  let globals: Data['vars'] | undefined, skipped: unknown[] | undefined;
  let serial = 0;
  // Read parents first, independent of the order returned by the local filesystem.
  const rank = (path: string) =>
    path.split('/').length * 2 + Number(!/\/(opencollection|folder)\.yml$/.test(path));
  files.sort((a, b) => rank(a.path) - rank(b.path));
  for (const { path, content } of files) {
    try {
      if (path === 'workspace.yml') {
        const doc = z
          .object({
            collections: z.array(z.object({ path: z.string() })),
            'x-web': z.object({ workspaceId: id, skipped: z.array(z.unknown()) }),
          })
          .parse(read(content));
        if (doc['x-web'].workspaceId !== workspaceId) throw new Error();
        skipped = doc['x-web'].skipped;
        for (const { path } of doc.collections) {
          if (roots.has(path) || path.includes('/') || !safe(path)) throw new Error();
          roots.set(path, roots.size);
        }
        continue;
      }
      if (path === 'environments/Global.yml') {
        globals = env.parse(read(content)).variables;
        continue;
      }
      const parts = path.split('/');
      const filename = parts.pop()!;
      const dir = parts.join('/');
      const ref = 'file' + ++serial;
      if (
        !(parts.length === 2 && parts[1] === 'environments') &&
        (filename === 'opencollection.yml' || filename === 'folder.yml')
      ) {
        const root = filename === 'opencollection.yml';
        const doc = container.parse(read(content));
        const parentRef = dirs.get(parts.slice(0, -1).join('/'));
        if (
          (root ? parts.length !== 1 || !doc.opencollection : !parentRef || doc.info.type !== 'folder') ||
          dirs.has(dir)
        )
          throw new Error();
        const key = doc['x-web']?.ref ?? ref;
        dirs.set(dir, key);
        items.push({
          kind: root ? 'collection' : 'folder',
          name: doc.info.name,
          ref: key,
          parentRef,
          data: doc.request,
          seq: root ? (roots.get(dir) ?? roots.size) : doc.info.seq,
        });
        continue;
      }
      const environment = parts.length === 2 && parts[1] === 'environments' && filename.endsWith('.yml');
      const parentRef = dirs.get(environment ? parts[0] : dir);
      if (!parentRef) throw new Error();
      if (environment) {
        const doc = env.parse(read(content));
        items.push({ kind: 'environment', name: doc.name, ref, parentRef, data: { vars: doc.variables } });
        continue;
      }
      if (filename.endsWith('.js')) {
        items.push({
          kind: 'js',
          name: filename,
          ref,
          parentRef,
          data: { body: content.startsWith(alias) ? content.slice(alias.length) : content, mode: 'text' },
        });
        continue;
      }
      const { info, http, runtime, 'x-web': extra } = request.parse(read(content));
      const { body, method, headers, auth } = http;
      const same = extra?.params && extra.url !== undefined && queryUrl(extra.url, extra.params) === http.url;
      const common = {
        ...runtime,
        ...auth,
        method,
        url: same ? extra.url : http.url,
        params: [...(same ? extra.params! : []), ...http.params],
      };
      const fields = {
        headers,
        mode:
          body?.type === 'form-urlencoded'
            ? 'form'
            : body?.type === 'multipart-form'
              ? 'multipart'
              : (body?.type ?? 'none'),
        body: typeof body?.data === 'string' ? body.data : '',
        form: Array.isArray(body?.data) ? body.data : [],
      };
      const node = { kind: 'request', ref, parentRef, seq: info.seq };
      if (!extra?.group) {
        items.push({ ...node, name: info.name, data: { ...common, ...fields } });
        continue;
      }
      const separator = splitTests.trim();
      const idx = common.tests.indexOf(separator);
      const prefix = extra.name + ' · ';
      if (idx < 0 || !extra.id || !extra.name || !extra.base || !info.name.startsWith(prefix))
        throw new Problem('请保留 Example 的名称前缀、元数据及测试分隔注释');
      const e = {
        seq: info.seq,
        ...fields,
        id: extra.id,
        name: info.name.slice(prefix.length),
        description: extra.description,
        tests: common.tests.slice(idx + separator.length).replace(/^\r?\n/, ''),
      };
      common.tests = common.tests.slice(0, idx).replace(/\r?\n$/, '');
      const data = { ...common, ...extra.base };
      const signature = JSON.stringify([parentRef, extra.name, data]);
      const previous = groups.get(extra.group);
      if (previous) {
        if (previous.signature !== signature)
          throw new Problem('同一请求的所有 Example 必须同步修改公共字段');
        previous.examples.push(e);
        previous.node.seq = Math.min(previous.node.seq ?? 0, info.seq ?? 0);
      } else {
        const examples = [e];
        const baseNode = { ...node, name: extra.name, data: { ...data, examples } };
        groups.set(extra.group, { signature, examples, node: baseNode });
        items.push(baseNode);
      }
    } catch (err) {
      throw new Problem(
        path + ' ' + (err instanceof Problem ? err.message : '格式错误、缺少父目录或包含不支持的字段'),
      );
    }
  }
  if (!globals || !skipped) throw new Problem('缺少 workspace.yml 或 environments/Global.yml');
  for (const root of roots.keys())
    if (!dirs.has(root)) throw new Problem('workspace.yml 中列出的集合缺少 opencollection.yml');
  for (const { examples } of groups.values()) {
    examples.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    for (const e of examples) delete e.seq;
  }
  items.sort((a, b) => Number(!!a.parentRef) - Number(!!b.parentRef) || (a.seq ?? 0) - (b.seq ?? 0));
  return {
    format: 'bruno-workspace-v1',
    workspaceId,
    globals: { version: 1, vars: globals },
    items: [...items.map(({ seq, ...n }) => n), ...skipped],
  };
}

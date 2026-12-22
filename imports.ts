import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Pool, ResultSetHeader } from 'mysql2/promise';
import { z } from 'zod';
import { Problem, create, empty, type Data, type Item } from './model.ts';
import { seal, mergeSecrets } from './secrets.ts';
const bru = createRequire(import.meta.url)('@usebruno/lang');
type NodeInput = { name: string; kind: Item['kind']; data: Data; children: NodeInput[] };
const group = (name: string, kind: Item['kind'] = 'folder'): NodeInput => ({
  name,
  kind,
  data: { ...empty },
  children: [],
});
function pairs(list: any[] = [], variables = false) {
  return list.map((x) => ({
    name: String(x.key ?? x.name ?? ''),
    value: String(x.value ?? ''),
    enabled: x.enabled !== false && !x.disabled,
    ...(variables && {
      secret:
        !!x.secret || x.type === 'secret' || /pass(word)?|token|secret|api[_-]?key/i.test(x.name ?? x.key),
    }),
  }));
}
function request(name: string, r: any) {
  const n = group(name, 'request'),
    d = n.data;
  d.url = typeof r.url === 'string' ? r.url : (r.url?.raw ?? '');
  if (!d.url) throw new Problem('缺少 HTTP 地址：' + name);
  d.method = (r.method || 'GET').toUpperCase();
  d.headers = pairs(r.header ?? r.headers);
  d.vars = pairs(r.vars?.req ?? r.vars?.preRequest, true);
  const query = r.url?.query ?? r.params?.filter((p: any) => !p.type || p.type === 'query');
  if (query?.length) {
    d.params = pairs(query);
    d.url = d.url.split('?')[0];
  }
  const b = r.body ?? {},
    mode = b.mode ?? Object.keys(b)[0];
  if (['raw', 'json', 'text', 'xml'].includes(mode)) {
    d.body = String(b[mode] ?? '');
    d.mode =
      mode === 'json' || b.options?.raw?.language === 'json' || /^\s*[\[{]/.test(d.body) ? 'json' : 'text';
  } else if (
    [
      'urlencoded',
      'formdata',
      'formUrlEncoded',
      'multipartForm',
      'form-urlencoded',
      'multipart-form',
    ].includes(mode)
  ) {
    d.mode = /url/i.test(mode) ? 'form' : 'multipart';
    d.form = pairs((b[mode] ?? []).filter((x: any) => x.type !== 'file'));
  }
  const auth = r.auth ?? {},
    type = auth.type ?? auth.mode ?? Object.keys(auth)[0];
  const a = Array.isArray(auth[type])
    ? Object.fromEntries(auth[type].map((x: any) => [x.key, x.value]))
    : auth[type];
  if (type === 'bearer' && a?.token) d.token = a.token;
  if (type === 'basic' && a) {
    d.auth = 'basic';
    d.username = a.username ?? '';
    d.password = a.password ?? '';
  }
  if (type === 'apikey' && a) {
    d.auth = 'key';
    d.keyName = a.key ?? 'X-API-Key';
    d.keyValue = a.value ?? '';
    d.keyLocation = a.in === 'query' ? 'query' : 'header';
  }
  if (Array.isArray(r.examples)) {
    const names = new Set<string>();
    d.examples = r.examples
      .filter((e: any) => e?.request)
      .map((e: any, i: number) => {
        const base =
          String(e.name ?? '')
            .trim()
            .slice(0, 240) || 'Example ' + (i + 1);
        let name = base,
          count = 1;
        while (names.has(name)) name = base + ' (' + ++count + ')';
        names.add(name);
        const { headers, mode, body, form } = request(name, {
          url: d.url,
          headers: e.request.headers ?? e.request.header,
          body: e.request.body,
        }).data;
        return {
          id: randomUUID(),
          name,
          description: String(e.description ?? '').slice(0, 2000),
          headers,
          mode,
          body,
          form,
        };
      });
  }
  return n;
}
function fromJson(src: any) {
  const root = group(src.info?.name ?? src.name ?? 'Imported', 'collection');
  root.data.vars = pairs(src.variable ?? src.root?.request?.vars?.req, true);
  function children(parent: NodeInput, items: any[], depth: number) {
    if (depth > 12) throw new Problem('目录层级过深');
    for (const item of items) {
      const nested = item.item ?? item.items;
      if (item.request && item.type !== 'folder')
        parent.children.push(
          request(
            item.name,
            typeof item.request === 'string'
              ? { url: item.request }
              : { ...item.request, examples: item.examples ?? item.request.examples },
          ),
        );
      else if (Array.isArray(nested)) {
        const folder = group(item.name);
        parent.children.push(folder);
        children(folder, nested, depth + 1);
      } else throw new Problem('无法识别集合中的条目');
    }
  }
  children(root, src.item ?? src.items, 1);
  for (const env of src.environments ?? []) {
    const e = group(env.name, 'environment');
    e.data.vars = pairs(env.variables, true);
    root.children.push(e);
  }
  return root;
}
export function parseCollection(input: unknown) {
  const files = z
    .array(z.object({ path: z.string(), text: z.string() }))
    .min(1)
    .max(1000)
    .parse(input);
  try {
    if (files.length === 1 && files[0].path.endsWith('.json'))
      return fromJson(JSON.parse(files[0].text.replace(/^\uFEFF/, '')));
    const root = group(files[0].path.split('/')[0] || 'Bruno', 'collection');
    for (const f of files) {
      const parts = f.path.split('/'),
        file = parts.pop()!;
      if (parts.length) parts.shift();
      if (file === 'bruno.json') {
        root.name = JSON.parse(f.text).name || root.name;
        continue;
      }
      if (!file.endsWith('.bru')) continue;
      const name = file.slice(0, -4);
      if (parts[0] === 'environments') {
        const e = group(name, 'environment');
        e.data.vars = pairs(bru.bruToEnvJsonV2(f.text).variables, true);
        root.children.push(e);
        continue;
      }
      let parent = root;
      for (const part of parts) {
        let folder = parent.children.find((x) => x.kind === 'folder' && x.name === part);
        if (!folder) {
          folder = group(part);
          parent.children.push(folder);
        }
        parent = folder;
      }
      if (file === 'collection.bru' || file === 'folder.bru') {
        parent.data.vars = pairs(bru.collectionBruToJson(f.text).vars?.req, true);
        continue;
      }
      const r = bru.bruToJsonV2(f.text);
      if (!r.http) throw new Problem('不支持的 Bruno 文件：' + file);
      parent.children.push(request(r.meta?.name || name, { ...r, ...r.http, auth: r.auth }));
    }
    if (!root.children.length) throw new Problem('没有找到可导入的条目');
    return root;
  } catch (e) {
    if (e instanceof Problem) throw e;
    throw new Problem('集合解析失败，请检查 JSON 或 .bru 文件格式');
  }
}
export async function importCollection(pool: Pool, input: unknown, workspaceId: number) {
  const root = parseCollection(input);
  const conn = await pool.getConnection();
  let total = 0;
  async function save(n: NodeInput, parent_id: number | null, depth: number) {
    if (++total > 2000 || depth > 13) throw new Problem('集合超过 2000 项或目录过深');
    const v = create.parse({ ...n, parent_id });
    const [row] = await conn.execute<ResultSetHeader>(
      'INSERT INTO bruno_nodes (workspace_id,parent_id,kind,name,data) VALUES (?,?,?,?,?)',
      [
        workspaceId,
        parent_id,
        v.kind,
        v.name,
        JSON.stringify({ ...v.data, vars: seal(mergeSecrets(v.data.vars)) }),
      ],
    );
    for (const child of n.children) await save(child, row.insertId, depth + 1);
  }
  try {
    await conn.beginTransaction();
    await save(root, null, 1);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

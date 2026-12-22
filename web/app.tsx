import { NodeMenu, GroupDialog, shortcuts, type Command, type Menu } from './node-menu.tsx';
import { ScriptRun, runtimeRows, type Runtime } from './scripts.ts';
import { useDrafts, type Draft } from './drafts.ts';
import { DraftPanel } from './draft-panel.tsx';
import { WorkspacePicker } from './workspaces.tsx';
import { useEffect, useState, useRef, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from 'styled-components';
import {
  IconCube,
  IconCode,
  IconSearch,
  IconHistory,
  IconSun,
  IconMoon,
  IconPlus,
  IconFolderPlus,
  IconStack2Filled,
  IconFolderFilled,
  IconFolderOpenFilled,
  IconChevronRight,
  IconChevronDown,
  IconDots,
  IconX,
  IconDatabase,
  IconRefresh,
  IconSettings,
  IconLayoutSidebar,
} from '@tabler/icons-react';
import dark, { palette as night } from './vendor/bruno/dark.js';
import light, { palette as day } from './vendor/bruno/light.js';
import Method from './vendor/bruno/RequestMethod/index.js';
import { type Example, empty, type Item, type Data, type HistoryEntry } from '../model.ts';
import { ModulePaths, JsonEditor } from './json.tsx';
import { moduleFiles, moduleVersions, layersFor, parentsFor, hasScripts } from '../variables.ts';
import { Tools, session } from './dialogs.tsx';
import { Layers } from './variables.tsx';
import { Editor, GroupConfig, type Attachment, Pairs, type Result } from './editor.tsx';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import './style.css';

class Conflict extends Error {}
class ParentConflict extends Conflict {}
function workspaceApi(workspaceId: number) {
  return async function api<T>(
    path: string,
    method = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const r = await fetch('/api/' + path, {
      method,
      headers: { 'X-Workspace-Id': String(workspaceId), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const v = await r.json();
    if (r.status === 409 && v.parentConflict) throw new ParentConflict(v.error);
    if (r.status === 409) throw new Conflict(v.error);
    if (!r.ok) throw Error(v.error || '操作失败');
    return v;
  };
}
const labels = {
  global: '全局变量',
  collection: '集合',
  folder: '文件夹',
  request: '请求',
  environment: '环境',
  js: 'JS 文件',
};
type Modal = {
  variableRow?: number;
  clone?: Item;
  renameOnly?: boolean;
  scripts?: boolean;
  recoverId?: number;
  copy?: Data;
  kind: Item['kind'] | 'global';
  parent_id: number | null;
  item?: Item;
};
function App() {
  const [workspaceId, setId] = useState(Number(sessionStorage.workspaceId || localStorage.workspaceId) || 1);
  function activate(id: number) {
    sessionStorage.workspaceId = localStorage.workspaceId = String(id);
    setId(id);
  }
  useEffect(() => {
    sessionStorage.workspaceId = String(workspaceId);
  }, [workspaceId]);
  return <Workspace key={workspaceId} workspaceId={workspaceId} activate={activate} />;
}
function Workspace({ workspaceId, activate }: { workspaceId: number; activate: (id: number) => void }) {
  const [api] = useState(() => workspaceApi(workspaceId));
  const suffix = workspaceId === 1 ? '' : '.' + workspaceId;

  const [tool, showTool] = useState('');
  const [attachments, setAttachments] = useState<Record<number, Attachment[]>>({});
  const [drag, dragging] = useState<Item | null>(null);
  const [over, highlight] = useState<number | null>(null);
  async function reorder(target: Item) {
    const source = drag;
    dragging(null);
    highlight(null);
    if (!source || source.id === target.id || source.parent_id !== target.parent_id) return;
    const siblings = items.filter((n) => n.parent_id === target.parent_id && n.kind !== 'environment');
    const index = siblings.indexOf(target);
    siblings.splice(siblings.indexOf(source), 1);
    siblings.splice(index, 0, source);
    try {
      const ids = siblings.map((n) => n.id);
      await api('order', 'POST', { parent_id: target.parent_id, ids });
      setItems((list) => {
        const sorted = ids.map((id) => list.find((n) => n.id === id)).filter((x): x is Item => !!x);
        let i = 0;
        return list.map((n) => (ids.includes(n.id) ? sorted[i++] : n));
      });
    } catch (e) {
      message(e);
    }
  }
  const [globals, setGlobals] = useState<{ vars: Data['vars']; version: number }>({ vars: [], version: 0 });
  const [focus, focusGroup] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [current, select] = useState(Number(localStorage['lastRequest' + suffix]) || 0);
  const [tabs, setTabs] = useState<number[]>([]);
  const local = useDrafts(workspaceId);
  const { drafts } = local;
  const [panel, showPanel] = useState<number | null>(null);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [closed, fold] = useState<number[]>([]);
  const [result, receive] = useState<Record<number, { response?: Result; error?: string }>>({});
  const [busy, mark] = useState<Record<number, AbortController>>({});
  const [history, showHistory] = useState<HistoryEntry[] | null>(null);
  const [selectedTest, selectTest] = useState<string>();
  useEffect(() => {
    selectTest(undefined);
  }, [current]);
  const [exampleId, chooseExample] = useState<string>();
  const [exampleClosed, collapseExamples] = useState<number[]>([]);
  const [menu, setMenu] = useState<Menu>();
  const [clipboard, setClipboard] = useState<Item>();
  const [groupView, setGroupView] = useState<{ root: Item; info: boolean }>();
  const [modal, edit] = useState<Modal | null>(null);
  const [name, rename] = useState('');
  const [groupData, setGroupData] = useState<Data>(empty);
  const isGroup = modal?.kind === 'collection' || modal?.kind === 'folder';
  const [vars, setVars] = useState<Data['vars']>([]);
  const quickVar = modal?.variableRow === undefined ? undefined : vars[modal.variableRow];
  const [loading, load] = useState(true);
  const [pending, setPending] = useState(false);
  const [notice, notify] = useState('');
  const [filter, search] = useState('');
  const [collapsed, toggle] = useState(window.innerWidth <= 680);
  const [darkMode, switchTheme] = useState(localStorage.theme !== 'light');
  const [envs, setEnvs] = useState<Record<number, number>>(
    JSON.parse(localStorage['environments' + suffix] || '{}'),
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const find = (id: number | null) => items.find((n) => n.id === id);
  const active = find(current);
  function ancestor(n?: Item): Item | undefined {
    return n?.parent_id ? ancestor(find(n.parent_id)) : n;
  }
  const collection = ancestor(active) ?? ancestor(find(focus)) ?? items.find((n) => n.kind === 'collection');
  const environments = items.filter((n) => n.kind === 'environment' && n.parent_id === collection?.id);
  const env = environments.find((e) => e.id === envs[collection?.id || 0]);
  const scope = collection?.id + '-' + (env?.id ?? 0);
  const [runtimes, setRuntimes] = useState<Record<string, Runtime>>({});
  const resets = useRef(new Map<string, number>());
  const generation = resets.current.get(scope) ?? 0;
  const runtime = runtimes[scope];
  const runtimeDisplay = useMemo(
    () => runtimeRows(runtime ?? new Map()).map((v) => ({ ...v, value: '', secret: true })),
    [runtime],
  );
  const trusted = useRef(new Map<number, string>());
  const group = (!active && find(focus)) || collection;
  const draft = drafts[current];
  const conflict = active && draft && draft.baseVersion !== active.version;
  const data = active && (draft?.data || active.data);
  const parents = active ? parentsFor(items, active.parent_id) : [];
  const moduleRoot = isGroup ? ancestor(modal.item ?? find(modal.parent_id)) : collection;
  const paths = useMemo(
    () => (moduleRoot ? moduleFiles(items, moduleRoot.id).map((f) => f.path) : []),
    [items, moduleRoot],
  );
  const missing = Object.values(drafts).filter((d) => !find(d.id));
  const draftCount = Object.keys(drafts).length;
  async function latest() {
    const list = await api<Item[]>('tree');
    setItems(list);
    setRefreshFailed(false);
    setTabs((t) => t.filter((id) => list.some((n) => n.id === id)));
    return list;
  }
  async function reconcile(id: number) {
    try {
      const list = await latest();
      if (drafts[id]) showPanel(id);
      else notify(list.some((n) => n.id === id) ? '请求已更新，请核对后重试' : '原请求已删除');
    } catch (e) {
      message(e);
    }
  }
  async function discard(d: Draft) {
    if (!confirm('放弃「' + d.name + '」的本地草稿？此操作无法撤销。')) return;
    try {
      await latest();
      if (!local.discard(d)) return notify('草稿已更改，请重新确认');
      showPanel(null);
      notify('已放弃本地草稿');
    } catch (e) {
      alert((e as Error).message);
    }
  }
  function recover(d: Draft) {
    const parent = find(d.parentId) ?? items.find((n) => n.kind === 'collection');
    if (!parent) return alert('请先创建一个集合，再从本地草稿另存。');
    showPanel(null);
    edit({
      kind: d.js ? 'js' : 'request',
      parent_id: parent.id,
      copy: d.data,
      recoverId: find(d.id) ? undefined : d.id,
    });
    rename(d.js ? d.name.slice(0, -3).slice(0, 246) + ' 副本.js' : d.name.slice(0, 250) + ' 副本');
    setVars(d.data.vars.filter((r) => !r.stored));
  }
  function message(e: unknown) {
    notify(e instanceof Error ? e.message : String(e));
  }
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => notify(''), 4500);
      return () => clearTimeout(t);
    }
  }, [notice]);
  async function refresh() {
    try {
      const [list, g] = await Promise.all([api<Item[]>('tree'), api<typeof globals>('globals')]);
      setGlobals(g);
      setItems(list);
      const first =
        list.find((n) => n.id === current && (n.kind === 'request' || n.kind === 'js')) ||
        list.find((n) => n.kind === 'request');
      select(first?.id || 0);
      setTabs(first ? [first.id] : []);
      setRefreshFailed(false);
      showHistory(null);
    } catch (e) {
      setRefreshFailed(true);
      message(e);
    } finally {
      load(false);
    }
  }
  useEffect(() => {
    if (local.ready) refresh();
  }, [local.ready]);
  useEffect(() => {
    if (!loading) localStorage['lastRequest' + suffix] = current;
  }, [current, loading]);
  function open(id: number) {
    if (window.innerWidth <= 680) toggle(true);
    setTabs((t) => (t.includes(id) ? t : [...t, id]));
    select(id);
  }
  function close(id: number) {
    if (attachments[id]?.length && !confirm('关闭会移除附件，是否继续？')) return;
    local.flush();
    setAttachments((all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
    const rest = tabs.filter((i) => i !== id);
    setTabs(rest);
    if (id === current) select(rest.at(-1) || 0);
  }
  function choose(root: number, id: number) {
    const next = { ...envs, [root]: id };
    setEnvs(next);
    localStorage['environments' + suffix] = JSON.stringify(next);
  }
  function pathFor(n: Item): string {
    const parent = find(n.parent_id);
    return parent ? pathFor(parent) + ' / ' + n.name : n.name;
  }
  function duplicate(n: Item) {
    const source = drafts[n.id]?.data || n.data;
    edit({ kind: n.kind, parent_id: n.parent_id, copy: source });
    rename(n.kind === 'js' ? n.name.slice(0, -3).slice(0, 246) + ' 副本.js' : n.name.slice(0, 250) + ' 副本');
    setVars(source.vars.filter((r) => !r.stored));
    if (source.vars.some((r) => r.stored)) notify('副本不会复制已加密的请求变量，请重新填写');
  }
  async function saveExamples(values: Example[]) {
    if (!active || active.kind !== 'request' || pending || conflict)
      throw Error('请先处理请求版本冲突或等待保存完成');
    const result = await api<{ version: number; examples: Example[] }>(
      'nodes/' + active.id + '/examples',
      'PUT',
      { values, version: active.version },
    );
    const next = { ...active, version: result.version, data: { ...active.data, examples: result.examples } };
    setItems((old) => old.map((n) => (n.id === active.id ? next : n)));
    if (draft)
      local.update(
        active.id,
        {
          ...draft,
          baseVersion: next.version,
          baseData: next.data,
          data: { ...draft.data, examples: next.data.examples },
        },
        true,
      );
    collapseExamples((old) => old.filter((id) => id !== active.id));
    notify('示例已更新');
  }
  async function command(node: Item, cmd: Command) {
    setMenu(undefined);
    if (pending) return;
    if (cmd === 'example' || cmd === 'examples') {
      open(node.id);
      chooseExample(cmd === 'example' ? 'new' : 'manage');
      return;
    }
    if (cmd === 'duplicate') return duplicate(node);
    if (cmd === 'js' || cmd === 'request' || cmd === 'folder' || cmd === 'environment')
      return start(cmd, node.id);
    if (cmd === 'settings' || cmd === 'script')
      return start(node.kind, node.parent_id, node, cmd === 'script');
    if (cmd === 'info' || cmd === 'run') return setGroupView({ root: node, info: cmd === 'info' });
    if (cmd === 'delete') return remove(node);
    if (cmd === 'copy') {
      setClipboard(node);
      return notify('已复制「' + node.name + '」，可在本工作区粘贴');
    }
    if (cmd === 'rename') {
      rename(node.name);
      edit({ kind: node.kind, parent_id: node.parent_id, item: node, renameOnly: true });
      return;
    }
    if (cmd === 'ignore') {
      setPending(true);
      try {
        const v = await api<Partial<Item>>('nodes/' + node.id, 'PUT', {
          ...node,
          data: { ...node.data, ignored: !node.data.ignored },
        });
        setItems((prev) => prev.map((n) => (n.id === node.id ? { ...n, ...v } : n)));
        notify(node.data.ignored ? '已取消忽略' : '批量运行将跳过此目录及子项');
      } catch (e) {
        message(e);
      } finally {
        setPending(false);
      }
      return;
    }
    const source = cmd === 'clone' ? node : clipboard;
    if (!source) return notify('请先复制集合或文件夹');
    const parent_id = cmd === 'clone' ? node.parent_id : source.kind === 'collection' ? null : node.id;
    let candidate = source.name;
    let index = 0;
    while (items.some((n) => n.kind === source.kind && n.parent_id === parent_id && n.name === candidate)) {
      index++;
      candidate = source.name.slice(0, 240) + ' 副本' + (index === 1 ? '' : ' ' + index);
    }
    rename(candidate);
    edit({ kind: source.kind, parent_id, clone: source });
  }
  function openVariable(name: string) {
    if (!collection) return;
    const sources = [undefined, ...parents, ...(env ? [env] : [])];
    for (const item of sources.reverse()) {
      const rows = item?.data.vars ?? globals.vars;
      const index = rows.findLastIndex((row) => row.enabled && row.name.trim() === name);
      if (index < 0) continue;
      rename(item?.name ?? '');
      setGroupData(item?.data ?? empty);
      setVars(rows);
      edit({ kind: item?.kind ?? 'global', parent_id: item?.parent_id ?? null, item, variableRow: index });
      return;
    }
    const rows = env?.data.vars ?? [];
    const disabled = rows.findIndex((row) => row.name.trim() === name);
    rename(env?.name ?? '');
    setVars(disabled >= 0 ? rows : [...rows, { name, enabled: true, value: '' }]);
    edit({
      kind: 'environment',
      parent_id: collection.id,
      item: env,
      variableRow: disabled >= 0 ? disabled : rows.length,
    });
  }
  function start(kind: Item['kind'], parent_id: number | null = null, item?: Item, scripts = false) {
    setGroupData(item?.data ?? empty);
    edit({ kind, parent_id, item, scripts });
    rename(item?.name || '');
    setVars(item?.data.vars || []);
  }
  useEffect(() => {
    if (modal) {
      dialog.current?.showModal();
      const field = dialog.current?.querySelector('input');
      field?.focus();
      if (modal.variableRow !== undefined) field?.select();
      if (modal.clone || modal.renameOnly) dialog.current?.querySelector('input')?.select();
    }
  }, [modal]);
  async function submit() {
    if (!modal || pending) return;
    const { kind, parent_id, item } = modal;
    setPending(true);
    try {
      if (modal.clone) {
        const cloned = await api<{ id: number }>('clone', 'POST', {
          id: modal.clone.id,
          version: modal.clone.version,
          name,
          parent_id,
        });
        edit(null);
        const list = await latest();
        fold([]);
        search('');
        focusGroup(cloned.id);
        notify('已创建「' + (list.find((n) => n.id === cloned.id)?.name ?? name) + '」');
        return;
      }
      if (kind === 'global') {
        setGlobals(await api<typeof globals>('globals', 'PUT', { version: globals.version, vars }));
        edit(null);
        return;
      }
      const body = {
        name,
        kind,
        parent_id,
        data: { ...(isGroup ? groupData : modal.copy || item?.data || empty), vars },
      };
      if (modal.renameOnly && item) body.data = item.data;
      if (item) {
        const v = await api<Partial<Item>>('nodes/' + item.id, 'PUT', { ...body, version: item.version });
        setItems((list) => list.map((n) => (n.id === item.id ? { ...n, ...v } : n)));
        const previous = drafts[item.id];
        if (previous && previous.baseVersion === item.version && v.version)
          local.update(
            item.id,
            { ...previous, name: v.name ?? name, parentId: parent_id, baseVersion: v.version },
            true,
          );
        if (parent_id !== item.parent_id) {
          fold([]);
          search('');
        }
      } else {
        const v = await api<Item>('nodes', 'POST', body);
        setItems((list) => [...list, v]);
        fold([]);
        search('');
        showHistory(null);
        if (kind === 'request' || kind === 'js') open(v.id);
        if (modal.recoverId) local.update(modal.recoverId);
        if (kind === 'collection' || kind === 'folder') {
          select(0);
          focusGroup(v.id);
        }
        if (kind === 'environment') choose(parent_id!, v.id);
      }
      edit(null);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  async function remove(n: Item) {
    const ids = new Set([n.id]);
    function collect(parent: number) {
      for (const item of items)
        if (item.parent_id === parent) {
          ids.add(item.id);
          collect(item.id);
        }
    }
    collect(n.id);
    if (!confirm('删除「' + n.name + '」及其全部内容和关联历史（共 ' + ids.size + ' 项）？此操作无法撤销。'))
      return;
    setPending(true);
    try {
      await api('nodes/' + n.id, 'DELETE', { version: n.version });
      setItems((list) => list.filter((v) => !ids.has(v.id)));
      setTabs(tabs.filter((id) => !ids.has(id)));
      if (ids.has(current)) select(0);
      if ([...ids].some((id) => drafts[id])) showPanel(0);
      edit(null);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  async function save() {
    if (!active || !data || pending) return;
    if (conflict) return showPanel(current);
    if (!draft) return notify('没有未保存的修改');
    setPending(true);
    try {
      const updated = await api<Partial<Item>>('nodes/' + current, 'PUT', {
        ...active,
        data: { ...data, examples: undefined },
      });
      setItems((list) => list.map((n) => (n.id === current ? { ...n, ...updated } : n)));
      local.saved({ ...active, ...updated }, data);
      notify(active.kind === 'js' ? 'JS 文件已保存' : '请求已保存');
    } catch (e) {
      if (e instanceof Conflict) await reconcile(current);
      else message(e);
    } finally {
      setPending(false);
    }
  }
  async function send() {
    if (active?.kind === 'js') return;
    if (busy[current]) return busy[current].abort();
    if (!active || !data?.url.trim()) return notify('请填写请求地址');
    if (
      conflict &&
      !confirm(
        '草稿基于 v' +
          draft.baseVersion +
          '，服务端已是 v' +
          active.version +
          '。仅发送本地草稿，不覆盖服务端，是否继续？',
      )
    )
      return;
    const filesJS = moduleFiles(items, parents[0].id);
    const example = active.data.examples?.find((x) => x.id === selectedTest && x.tests?.trim());
    const chain = [...parents, { ...active, data }].filter(
      (n) => hasScripts(n) || (n.kind === 'request' && !!example),
    );

    if (chain.length) {
      const code = JSON.stringify([
        moduleVersions(filesJS),
        example?.tests,
        chain.map((n) => [n.id, n.data.preRequest, n.data.postResponse, n.data.tests]),
      ]);
      if (trusted.current.get(current) !== code) {
        if (
          !confirm(
            (filesJS.length ? '可加载本集合的 ' + filesJS.length + ' 个已保存 JS 文件，请先核对代码。' : '') +
              '脚本来源：' +
              chain.map((n) => n.name).join(' / ') +
              (example ? ' / Example ' + example.name : '') +
              '。脚本可修改发送内容和目标地址，读取响应及运行时变量。请先检查 Script、Tests 和继承的脚本。信任并执行？',
          )
        )
          return;
        trusted.current.set(current, code);
      }
    }
    const controller = new AbortController();
    mark((m) => ({ ...m, [current]: controller }));
    try {
      const run = new ScriptRun(
        chain,
        data,
        layersFor(items, active, env?.id ?? null, globals.vars),
        env?.data.vars ?? [],
        runtime ?? new Map(),
        controller.signal,
        items,
        filesJS,
      );
      run.example = example;
      await run.phase('preRequest');
      const files =
        run.data.mode === 'multipart' && !['GET', 'HEAD'].includes(run.data.method)
          ? await Promise.all(
              (attachments[current] ?? []).map(async ({ name, file }) => {
                if (!name.trim()) throw Error('请填写文件字段名');
                const bytes = await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(String(reader.result).split(',')[1]);
                  reader.onerror = () => reject(Error('读取附件失败'));
                  reader.readAsDataURL(file);
                });
                return { name, filename: file.name, bytes };
              }),
            )
          : undefined;
      const response = await api<Result>(
        'send',
        'POST',
        {
          requestId: current,
          expectedVersion: active.version,
          expectedModules: chain.length ? moduleVersions(filesJS) : undefined,
          expectedParents: parents.map(({ id, version }) => ({ id, version })),
          data: run.payload(),
          session,
          files,
          environmentId: env?.id ?? null,
        },
        controller.signal,
      );
      await run.phase('postResponse', response);
      await run.phase('tests', response);
      if (!controller.signal.aborted) {
        response.report = run.report;
        if (chain.length) {
          setRuntimes((prev) => {
            const vars = new Map(prev[scope]);
            // A clear while the request was in flight must not restore old tokens.
            if ((resets.current.get(scope) ?? 0) !== generation) return prev;
            for (const k of (runtime ?? new Map()).keys()) if (!run.vars.has(k)) vars.delete(k);
            for (const [k, v] of run.vars) if (!runtime?.has(k) || runtime.get(k) !== v) vars.set(k, v);
            return { ...prev, [scope]: vars };
          });
        }
      } else response.warning = '请求已发送，脚本执行已取消';
      receive((m) => ({ ...m, [current]: { response } }));
      if (response.warning) notify(response.warning);
      if (history)
        api<HistoryEntry[]>('history')
          .then((rows) => showHistory((prev) => (prev ? rows : null)))
          .catch(message);
    } catch (e) {
      if (e instanceof ParentConflict) {
        try {
          await latest();
          notify(e.message);
        } catch (err) {
          message(err);
        }
        return;
      }
      if (e instanceof Conflict) {
        await reconcile(current);
        return;
      }
      receive((m) => ({
        ...m,
        [current]: { error: controller.signal.aborted ? '已取消' : (e as Error).message },
      }));
    } finally {
      mark((m) => {
        const next = { ...m };
        delete next[current];
        return next;
      });
    }
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]') || modal || tool || !(e.ctrlKey || e.metaKey)) return;
      if (e.key === 's') {
        e.preventDefault();
        save();
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        send();
      }
    }
    function unload(e: BeforeUnloadEvent) {
      if (Object.values(attachments).some((a) => a.length)) e.preventDefault();
    }
    window.addEventListener('keydown', keys);
    window.addEventListener('beforeunload', unload);
    return () => {
      window.removeEventListener('keydown', keys);
      window.removeEventListener('beforeunload', unload);
    };
  });
  function tree(parent: number | null, depth = 0): React.ReactNode {
    return items
      .filter((n) => n.parent_id === parent && n.kind !== 'environment')
      .map((n) => {
        const examples = n.kind === 'request' ? (n.data.examples ?? []) : [];
        const unfolded = !exampleClosed.includes(n.id);
        const req = n.kind === 'request' || n.kind === 'js',
          expanded = !!filter || !closed.includes(n.id);
        if (filter && req && !n.name.toLowerCase().includes(filter.toLowerCase())) return null;
        return (
          <div
            key={n.id}
            className="treeEntry"
            style={{ '--indent': depth * 16 + 'px' } as React.CSSProperties}
          >
            <div
              onContextMenu={(e) => {
                if (n.kind !== 'js') {
                  e.preventDefault();
                  setMenu({ node: n, x: e.clientX, y: e.clientY });
                }
              }}
              draggable={!filter}
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', String(n.id));
                dragging(n);
              }}
              onDragEnd={() => {
                dragging(null);
                highlight(null);
              }}
              onDragOver={(e) => {
                if (drag && drag.parent_id === n.parent_id) {
                  e.preventDefault();
                  highlight(n.id);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                reorder(n);
              }}
              className={'row bar ' + (over === n.id ? 'over ' : '') + (current === n.id ? 'selected' : '')}
              data-leaf={(req && !examples.length) || undefined}
            >
              {examples.length > 0 && (
                <button
                  className="exampleToggle"
                  aria-expanded={unfolded}
                  title={unfolded ? '收起示例' : '展开示例'}
                  onClick={() =>
                    collapseExamples(
                      unfolded ? [...exampleClosed, n.id] : exampleClosed.filter((id) => id !== n.id),
                    )
                  }
                >
                  {unfolded ? <IconChevronDown /> : <IconChevronRight />}
                </button>
              )}
              <button
                className="node"
                onKeyDown={(e) => {
                  if (req) return;
                  if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    setMenu({ node: n, x: rect.left, y: rect.bottom });
                    return;
                  }
                  const cmd = shortcuts[e.key.toLowerCase()];
                  if (cmd && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    command(n, cmd);
                  }
                }}
                title={n.name}
                aria-expanded={req ? undefined : expanded}
                onClick={() => {
                  if (req) open(n.id);
                  else {
                    focusGroup(n.id);
                    if (!active || ancestor(n)?.id !== collection?.id) select(0);
                    fold(expanded ? [...closed, n.id] : closed.filter((id) => id !== n.id));
                  }
                }}
              >
                {n.kind === 'js' ? (
                  <strong className="jsTag">JS</strong>
                ) : req ? (
                  <Method item={{ type: 'http-request', request: drafts[n.id]?.data || n.data }} />
                ) : (
                  <>
                    {expanded ? <IconChevronDown /> : <IconChevronRight />}
                    {n.kind === 'collection' ? (
                      <IconStack2Filled className="treeCollection" aria-hidden="true" />
                    ) : expanded ? (
                      <IconFolderOpenFilled className="treeFolder" aria-hidden="true" />
                    ) : (
                      <IconFolderFilled className="treeFolder" aria-hidden="true" />
                    )}
                  </>
                )}
                <span style={n.data.ignored ? { opacity: 0.6, textDecoration: 'line-through' } : undefined}>
                  {n.name}
                </span>
                {drafts[n.id] && <small className="accent">●</small>}
              </button>
              <div className="actions">
                {n.kind === 'request' && (
                  <button title="新建 Example" onClick={() => command(n, 'example')}>
                    <IconPlus />
                  </button>
                )}
                {!req && (
                  <>
                    <button title="编辑脚本" onClick={() => start(n.kind, parent, n, true)}>
                      <IconCode />
                    </button>
                    <button title="新建请求" onClick={() => start('request', n.id)}>
                      <IconPlus />
                    </button>
                    <button title="新建文件夹" onClick={() => start('folder', n.id)}>
                      <IconFolderPlus />
                    </button>
                    {n.kind === 'collection' && (
                      <button title="新建环境" onClick={() => start('environment', n.id)}>
                        <IconDatabase />
                      </button>
                    )}
                  </>
                )}
                <button
                  title={req ? '编辑或删除' : '更多操作'}
                  aria-haspopup={req ? undefined : 'menu'}
                  onClick={(e) => {
                    if (req) return start(n.kind, parent, n);
                    const rect = e.currentTarget.getBoundingClientRect();
                    setMenu({ node: n, x: rect.left, y: rect.bottom });
                  }}
                >
                  <IconDots />
                </button>
              </div>
            </div>
            {unfolded &&
              examples.map((x) => (
                <div key={x.id} className="bar row exampleRow">
                  <button
                    className="node"
                    title={x.name}
                    onClick={() => {
                      open(n.id);
                      chooseExample(x.id);
                    }}
                  >
                    <small>E</small>
                    <span>{x.name}</span>
                  </button>
                </div>
              ))}
            {!req && expanded && tree(n.id, depth + 1)}
          </div>
        );
      });
  }
  const palette = darkMode ? night : day;
  return (
    <ThemeProvider theme={darkMode ? dark : light}>
      <ModulePaths.Provider value={paths}>
        <div
          className="app"
          style={
            {
              '--bg': palette.background.BASE,
              '--fg': palette.text.BASE,
              '--muted': palette.text.SUBTEXT0,
              '--line': palette.border.BORDER1,
              '--hover': palette.background.SURFACE0,
              '--accent': palette.primary.SOLID,
              '--green': palette.hues.GREEN,
              '--blue': palette.hues.BLUE,
              '--red': palette.hues.RED,
              colorScheme: darkMode ? 'dark' : 'light',
            } as React.CSSProperties
          }
        >
          <header className="bar">
            <button title="切换侧栏" onClick={() => toggle(!collapsed)}>
              <IconLayoutSidebar />
            </button>
            <WorkspacePicker
              api={api}
              id={workspaceId}
              activate={activate}
              canLeave={async () => {
                if (pending || Object.keys(busy).length) {
                  notify('请先完成保存或停止正在发送的请求');
                  return false;
                }
                if (
                  Object.values(attachments).some((a) => a.length) &&
                  !confirm('切换工作区将清除本地附件，是否继续？')
                )
                  return false;
                return local.canLeave();
              }}
            />
            <i />
            <button onClick={() => showTool('导入集合')}>导入集合</button>
            <button
              onClick={() => {
                if (!group) return notify('请先新建集合');
                showTool('导入 cURL');
              }}
            >
              导入 cURL
            </button>
            <button onClick={() => showTool('Cookies')}>Cookies</button>
            <button
              disabled={!globals.version}
              onClick={() => {
                rename('');
                setVars(globals.vars);
                edit({ kind: 'global', parent_id: null });
              }}
            >
              全局变量
            </button>
            <strong>
              <img src="/logo.png" />
              Bruno
            </strong>
            <button
              title="切换主题"
              onClick={() => {
                localStorage.theme = darkMode ? 'light' : 'dark';
                switchTheme(!darkMode);
              }}
            >
              {darkMode ? <IconSun /> : <IconMoon />}
            </button>
          </header>
          {menu && (
            <NodeMenu menu={menu} clipboard={clipboard} close={() => setMenu(undefined)} action={command} />
          )}
          {groupView && (
            <GroupDialog
              {...groupView}
              globals={globals.vars}
              environment={envs[ancestor(groupView.root)?.id ?? 0] ?? 0}
              items={items}
              api={api}
              close={() => setGroupView(undefined)}
            />
          )}
          <main className="bar">
            {!collapsed && (
              <aside>
                <div className="bar heading">
                  <IconCube />
                  {history ? 'History' : 'Collections'}
                  <i />
                  <button title="刷新" disabled={!local.ready || pending} onClick={refresh}>
                    <IconRefresh />
                  </button>
                  <button
                    title={history ? '返回集合' : '历史记录'}
                    onClick={() =>
                      history
                        ? showHistory(null)
                        : api<HistoryEntry[]>('history').then(showHistory).catch(message)
                    }
                  >
                    {history ? <IconCube /> : <IconHistory />}
                  </button>
                  {clipboard?.kind === 'collection' && (
                    <button onClick={() => command(clipboard, 'paste')}>粘贴集合</button>
                  )}
                  <button title="新建集合" onClick={() => start('collection')}>
                    <IconPlus />
                  </button>
                </div>
                {history ? (
                  <>
                    {!history.length && <p>暂无请求历史</p>}
                    {history.map((h) => (
                      <button
                        className="record"
                        key={h.id}
                        onClick={() => {
                          open(h.request_id);
                          showHistory(null);
                        }}
                      >
                        <span>
                          {h.method}　{find(h.request_id)?.name}
                        </span>
                        <small>
                          {new Date(h.created_at).toLocaleString()} · {h.status} · {h.duration} ms
                        </small>
                      </button>
                    ))}
                  </>
                ) : (
                  <>
                    <label className="search bar">
                      <IconSearch />
                      <input placeholder="搜索请求" value={filter} onChange={(e) => search(e.target.value)} />
                    </label>
                    {tree(null)}
                    {!items.length && !loading && (
                      <button className="new" onClick={() => start('collection')}>
                        <IconPlus /> 新建集合
                      </button>
                    )}
                  </>
                )}
              </aside>
            )}
            <article>
              <div className="bar heading">
                {collection && (
                  <button title="集合设置" onClick={() => start('collection', null, collection)}>
                    <IconCube />
                    {collection.name}
                  </button>
                )}
                <i />
                {collection && (
                  <>
                    <div className="bar env">
                      <IconDatabase />
                      <select
                        aria-label="环境"
                        value={env?.id || 0}
                        onChange={(e) =>
                          e.target.value === 'new'
                            ? start('environment', collection.id)
                            : choose(collection.id, Number(e.target.value))
                        }
                      >
                        <option value="0">No Environment</option>
                        {environments.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.name}
                          </option>
                        ))}
                        <option value="new">＋ 新建环境</option>
                      </select>
                    </div>
                    <button title="环境设置" onClick={() => start('environment', collection.id, env)}>
                      <IconSettings />
                    </button>
                  </>
                )}
              </div>
              <div className="bar tabs">
                {tabs.map((id) => {
                  const n = find(id);
                  return (
                    n && (
                      <div key={id} className={'bar tab ' + (id === current ? 'chosen' : '')}>
                        <button onClick={() => open(id)}>
                          {n.kind === 'js' ? (
                            <strong className="jsTag">JS</strong>
                          ) : (
                            <Method item={{ type: 'http-request', request: drafts[id]?.data || n.data }} />
                          )}
                          <span>{n.name}</span>
                          {drafts[id] && <small className="accent">●</small>}
                        </button>
                        <button title="关闭" onClick={() => close(id)}>
                          <IconX />
                        </button>
                      </div>
                    )
                  );
                })}
                <button
                  title="添加请求"
                  onClick={() => (group ? start('request', group.id) : start('collection'))}
                >
                  <IconPlus />
                </button>
              </div>
              {local.error && <div className="draftBanner bad">草稿未能持久化 · {local.error}</div>}
              {refreshFailed && (
                <div className="draftBanner bad">
                  请求加载失败，请检查服务连接或加密密钥。<button onClick={refresh}>重试</button>
                </div>
              )}
              {!loading && !refreshFailed && missing.length > 0 && (
                <div className="draftBanner">
                  有 {missing.length} 份草稿的原节点已删除。
                  <button onClick={() => showPanel(missing[0].id)}>找回草稿</button>
                </div>
              )}
              {active && draft && (
                <div className="draftBanner">
                  <span>
                    {conflict
                      ? '版本冲突 · 本地 v' + draft.baseVersion + ' / 服务端 v' + active.version
                      : local.error
                        ? '草稿仅在内存中'
                        : local.saving
                          ? '正在保存本地草稿…'
                          : '本地草稿 · 未同步到服务器'}
                  </span>
                  <i />
                  {conflict && (
                    <button disabled={pending} onClick={() => showPanel(current)}>
                      处理冲突
                    </button>
                  )}
                  <button disabled={pending} onClick={() => discard(draft)}>
                    放弃修改
                  </button>
                </div>
              )}
              {active?.kind === 'js' && data ? (
                <div className="moduleEditor">
                  <div className="bar">
                    <strong className="jsTag">JS</strong>
                    <strong>{active.name}</strong>
                    <i />
                    <button title="编辑文件设置" onClick={() => start('js', active.parent_id, active)}>
                      设置
                    </button>
                    <button className="primary" disabled={pending || !draft} onClick={save}>
                      保存
                    </button>
                  </div>
                  <p className="muted">保存后可在本集合的脚本中引用。编辑草稿不会影响运行。</p>
                  <code>
                    require({JSON.stringify('/' + [...parents.slice(1), active].map((n) => n.name).join('/'))}
                    )
                  </code>
                  <JsonEditor
                    key={current}
                    script="JavaScript 模块"
                    text={data.body}
                    dark={darkMode}
                    change={(body) => local.change(active, { ...data, body })}
                  />
                </div>
              ) : active && data ? (
                <Editor
                  openVariable={openVariable}
                  examples={active.data.examples ?? []}
                  selectTest={selectTest}
                  exampleId={exampleId}
                  chooseExample={chooseExample}
                  saveExamples={saveExamples}
                  parents={parents}
                  key={current}
                  runtime={runtimeDisplay}
                  clearRuntime={() => {
                    resets.current.set(scope, generation + 1);
                    setRuntimes((prev) => ({ ...prev, [scope]: new Map() }));
                  }}
                  dark={darkMode}
                  files={attachments[current] ?? []}
                  setFiles={(files) => setAttachments((all) => ({ ...all, [current]: files }))}
                  layers={layersFor(items, active, env?.id ?? null, globals.vars)}
                  value={data}
                  change={(d) => local.change(active, d)}
                  save={save}
                  send={send}
                  busy={!!busy[current]}
                  dirty={!!drafts[current]}
                  {...result[current]}
                />
              ) : (
                <div className="center welcome">
                  <img src="/logo.png" />
                  <h2>{loading ? '正在加载…' : group?.name || 'Bruno'}</h2>
                  {!loading && (
                    <>
                      {group && (
                        <button className="primary" onClick={() => start('request', group.id)}>
                          <IconPlus />
                          新建请求
                        </button>
                      )}
                      <button className={collection ? '' : 'primary'} onClick={() => start('collection')}>
                        <IconCube />
                        新建集合
                      </button>
                      {group && (
                        <button onClick={() => start('folder', group.id)}>
                          <IconFolderPlus />
                          新建文件夹
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </article>
          </main>
          <footer className="bar">
            <IconDatabase /> MySQL <i />
            {draftCount > 0 && (
              <button disabled={pending || loading || refreshFailed} onClick={() => showPanel(0)}>
                本地草稿 ({draftCount})
              </button>
            )}
            　Bruno Web
          </footer>
          {panel !== null && (
            <DraftPanel
              id={panel}
              drafts={drafts}
              items={items}
              close={() => showPanel(null)}
              choose={showPanel}
              open={(id) => {
                showPanel(null);
                open(id);
              }}
              discard={discard}
              copy={recover}
              keep={(d, n) => {
                local.update(
                  d.id,
                  {
                    ...d,
                    name: n.name,
                    parentId: n.parent_id,
                    baseData: n.data,
                    baseVersion: n.version,
                    updatedAt: Date.now(),
                  },
                  true,
                );
                showPanel(null);
                open(n.id);
                notify('已保留本地版本，确认后请手动保存');
              }}
            />
          )}
          {notice && <div role="status">{notice}</div>}
          {tool && (
            <Tools
              kind={tool}
              close={() => showTool('')}
              api={api}
              apply={(d) => {
                edit({ kind: 'request', parent_id: group!.id, copy: d });
                rename('cURL Request');
                setVars([]);
              }}
              imported={async () => {
                const list = await api<Item[]>('tree');
                setItems((old) => [...old, ...list.filter((n) => !old.some((x) => x.id === n.id))]);
                search('');
                showHistory(null);
                toggle(false);
                notify('集合已导入');
              }}
            />
          )}
          {modal && quickVar ? (
            <dialog
              ref={dialog}
              className="quickVariable"
              aria-labelledby="variable-name"
              onCancel={(event) => pending ? event.preventDefault() : edit(null)}
            >
              <form onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}>
                <div className="bar">
                  <span className="muted">{labels[modal.kind]}{modal.item && ' · ' + modal.item.name}</span>
                  <i />
                  <button type="button" title="关闭" disabled={pending} onClick={() => edit(null)}>
                    <IconX />
                  </button>
                </div>
                <h3 id="variable-name">{'{{' + quickVar.name.trim() + '}}'}</h3>
                {!modal.item && modal.kind === 'environment' && (
                  <input className="box" required maxLength={255} placeholder="新环境名称"
                    value={name} onChange={(e) => rename(e.target.value)} />
                )}
                {!quickVar.enabled && <p className="muted">此变量已停用。修改值不会启用它。</p>}
                <input
                  className="box"
                  aria-label="变量值"
                  data-var-value
                  autoComplete="off"
                  spellCheck={false}
                  type={quickVar.secret ? 'password' : 'text'}
                  placeholder={quickVar.stored ? '已加密 · 输入新值替换' : '变量值'}
                  value={quickVar.value}
                  disabled={pending}
                  onChange={(e) => {
                    const value = e.target.value;
                    setVars((rows) => rows.map((r, i) =>
                      i === modal.variableRow ? { ...r, value, stored: false } : r
                    ));
                  }}
                />
                <div className="bar controls">
                  <i />
                  <button type="button" disabled={pending} onClick={() => edit(null)}>取消</button>
                  <button className="primary" disabled={pending || quickVar.stored || (modal.kind !== 'global' && !name.trim())}>
                    保存
                  </button>
                </div>
              </form>
            </dialog>
          ) : modal && (
            <dialog
              className={isGroup ? 'groupSettings' : undefined}
              ref={dialog}
              onCancel={() => edit(null)}
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
              >
                <div className="bar">
                  <h3>
                    {modal.clone
                      ? '克隆'
                      : modal.renameOnly
                        ? '重命名'
                        : modal.copy
                          ? '另存为'
                          : modal.item || modal.kind === 'global'
                            ? '编辑'
                            : '新建'}
                    {labels[modal.kind]}
                  </h3>
                  <i />
                  <button type="button" title="关闭" onClick={() => edit(null)}>
                    <IconX />
                  </button>
                </div>
                {modal.kind === 'request' || modal.kind === 'js' ? (
                  <p>保存位置</p>
                ) : (
                  <p>{find(modal.parent_id)?.name}</p>
                )}
                {(modal.kind === 'request' || modal.kind === 'js') && (
                  <select
                    aria-label="保存位置"
                    className="box"
                    style={{ margin: '0 0 12px' }}
                    value={modal.parent_id ?? ''}
                    onChange={(e) => edit({ ...modal, parent_id: Number(e.target.value) })}
                  >
                    {items
                      .filter((n) => n.kind === 'collection' || n.kind === 'folder')
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {pathFor(n)}
                        </option>
                      ))}
                  </select>
                )}
                {modal.kind !== 'global' && (
                  <>
                    <input
                      className="box"
                      autoFocus
                      required
                      maxLength={255}
                      placeholder="名称"
                      value={name}
                      onChange={(e) => rename(e.target.value)}
                    />
                  </>
                )}
                {modal.clone ? (
                  <p>
                    复制「{modal.clone.name}
                    」的最新已保存内容和全部子项，包括脚本和加密变量，不含历史和本地草稿。目标为{' '}
                    {modal.parent_id ? pathFor(find(modal.parent_id)!) : '当前工作区'}。
                  </p>
                ) : modal.renameOnly ? null : isGroup ? (
                  <Layers.Provider
                    value={[
                      globals.vars,
                      ...parentsFor(items, modal.parent_id).map((n) => n.data.vars),
                      vars,
                    ]}
                  >
                    <GroupConfig
                      initial={!!modal.scripts}
                      dark={darkMode}
                      value={groupData}
                      parents={parentsFor(items, modal.parent_id)}
                      patch={(v) => setGroupData((prev) => ({ ...prev, ...v }))}
                    >
                      <Pairs variables rows={vars} onChange={setVars} />
                    </GroupConfig>
                  </Layers.Provider>
                ) : modal.kind === 'js' ? (
                  <p className="muted">文件名自动补全 .js，移动或重命名后请同步更新引用路径。</p>
                ) : (
                  modal.kind !== 'request' && (
                    <>
                      <p>
                        {modal.kind === 'global'
                          ? '适用于所有集合，同名变量优先使用更具体的范围'
                          : labels[modal.kind] + '变量'}
                      </p>
                      <Pairs variables rows={vars} onChange={setVars} />
                    </>
                  )
                )}
                <div className="bar controls">
                  {(modal.item?.kind === 'request' || modal.item?.kind === 'js') && (
                    <button type="button" disabled={pending} onClick={() => duplicate(modal.item!)}>
                      {modal.kind === 'js' ? '复制文件' : '复制请求'}
                    </button>
                  )}
                  {modal.item && !modal.renameOnly && (
                    <button
                      disabled={pending}
                      type="button"
                      className="bad"
                      onClick={() => remove(modal.item!)}
                    >
                      删除
                    </button>
                  )}
                  <i />
                  <button type="button" onClick={() => edit(null)}>
                    取消
                  </button>
                  <button disabled={pending || (modal.kind !== 'global' && !name.trim())} className="primary">
                    {modal.item || modal.kind === 'global' ? '保存' : '创建'}
                  </button>
                </div>
              </form>
            </dialog>
          )}
        </div>
      </ModulePaths.Provider>
    </ThemeProvider>
  );
}
createRoot(document.getElementById('root')!).render(<App />);

import { WorkspacePicker } from './workspaces.tsx';
import { useEffect, useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from 'styled-components';
import {
  IconCube,
  IconSearch,
  IconHistory,
  IconSun,
  IconMoon,
  IconPlus,
  IconFolderPlus,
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
import { empty, type Item, type Data, type HistoryEntry } from '../model.ts';
import { layersFor } from '../variables.ts';
import { Tools, session } from './dialogs.tsx';
import { Editor, type Attachment, Pairs, type Result } from './editor.tsx';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import './style.css';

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
};
type Modal = { copy?: Data; kind: Item['kind'] | 'global'; parent_id: number | null; item?: Item };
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
  const [drafts, write] = useState<Record<number, Data>>({});
  const [closed, fold] = useState<number[]>([]);
  const [result, receive] = useState<Record<number, { response?: Result; error?: string }>>({});
  const [busy, mark] = useState<Record<number, AbortController>>({});
  const [history, showHistory] = useState<HistoryEntry[] | null>(null);
  const [modal, edit] = useState<Modal | null>(null);
  const [name, rename] = useState('');
  const [vars, setVars] = useState<Data['vars']>([]);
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
  const group = (!active && find(focus)) || collection;
  const data = active && (drafts[current] || active.data);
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
        list.find((n) => n.id === current && n.kind === 'request') || list.find((n) => n.kind === 'request');
      select(first?.id || 0);
      setTabs(first ? [first.id] : []);
      write({});
      showHistory(null);
    } catch (e) {
      message(e);
    } finally {
      load(false);
    }
  }
  useEffect(() => {
    refresh();
  }, []);
  useEffect(() => {
    if (!loading) localStorage['lastRequest' + suffix] = current;
  }, [current, loading]);
  function open(id: number) {
    if (window.innerWidth <= 680) toggle(true);
    setTabs((t) => (t.includes(id) ? t : [...t, id]));
    select(id);
  }
  function close(id: number) {
    if (drafts[id] && !confirm('放弃未保存的修改？')) return;
    setAttachments((all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
    const rest = tabs.filter((i) => i !== id);
    setTabs(rest);
    if (id === current) select(rest.at(-1) || 0);
    write((d) => {
      const v = { ...d };
      delete v[id];
      return v;
    });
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
    const source = drafts[n.id] || n.data;
    edit({ kind: 'request', parent_id: n.parent_id, copy: source });
    rename(n.name.slice(0, 250) + ' 副本');
    setVars(source.vars.filter((r) => !r.stored));
    if (source.vars.some((r) => r.stored)) notify('副本不会复制已加密的请求变量，请重新填写');
  }
  function start(kind: Item['kind'], parent_id: number | null = null, item?: Item) {
    edit({ kind, parent_id, item });
    rename(item?.name || '');
    setVars(item?.data.vars || []);
  }
  useEffect(() => {
    if (modal) {
      dialog.current?.showModal();
      dialog.current?.querySelector('input')?.focus();
    }
  }, [modal]);
  async function submit() {
    if (!modal || pending) return;
    const { kind, parent_id, item } = modal;
    setPending(true);
    try {
      if (kind === 'global') {
        setGlobals(await api<typeof globals>('globals', 'PUT', { version: globals.version, vars }));
        edit(null);
        return;
      }
      const body = { name, kind, parent_id, data: { ...(modal.copy || item?.data || empty), vars } };
      if (item) {
        const v = await api<Partial<Item>>('nodes/' + item.id, 'PUT', { ...body, version: item.version });
        setItems((list) => list.map((n) => (n.id === item.id ? { ...n, ...v } : n)));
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
        if (kind === 'request') open(v.id);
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
      write((d) => {
        const v = { ...d };
        ids.forEach((id) => delete v[id]);
        return v;
      });
      edit(null);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  async function save() {
    if (!active || !data || pending) return;
    setPending(true);
    try {
      const updated = await api<Partial<Item>>('nodes/' + current, 'PUT', { ...active, data });
      setItems((list) => list.map((n) => (n.id === current ? { ...n, ...updated } : n)));
      write((d) => {
        const next = { ...d };
        if (next[current] === data) delete next[current];
        return next;
      });
      notify('请求已保存');
    } catch (e) {
      message(e);
    } finally {
      setPending(false);
    }
  }
  async function send() {
    if (busy[current]) return busy[current].abort();
    if (!data?.url.trim()) return notify('请填写请求地址');
    const controller = new AbortController();
    mark((m) => ({ ...m, [current]: controller }));
    try {
      const files =
        data.mode === 'multipart' && !['GET', 'HEAD'].includes(data.method)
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
        { requestId: current, data, session, files, environmentId: env?.id ?? null },
        controller.signal,
      );
      receive((m) => ({ ...m, [current]: { response } }));
      if (response.warning) notify(response.warning);
      if (history)
        api<HistoryEntry[]>('history')
          .then((rows) => showHistory((prev) => (prev ? rows : null)))
          .catch(message);
    } catch (e) {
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
      if (Object.keys(drafts).length) e.preventDefault();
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
        const req = n.kind === 'request',
          expanded = !!filter || !closed.includes(n.id);
        if (filter && req && !n.name.toLowerCase().includes(filter.toLowerCase())) return null;
        return (
          <div key={n.id}>
            <div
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
              style={{ paddingLeft: 10 + depth * 15 }}
            >
              <button
                className="node"
                title={n.name}
                onClick={() => {
                  if (req) open(n.id);
                  else {
                    focusGroup(n.id);
                    if (!active || ancestor(n)?.id !== collection?.id) select(0);
                    fold(expanded ? [...closed, n.id] : closed.filter((id) => id !== n.id));
                  }
                }}
              >
                {req ? (
                  <Method item={{ type: 'http-request', request: drafts[n.id] || n.data }} />
                ) : expanded ? (
                  <IconChevronDown />
                ) : (
                  <IconChevronRight />
                )}
                <span>{n.name}</span>
              </button>
              <div className="actions">
                {!req && (
                  <>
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
                <button title="编辑或删除" onClick={() => start(n.kind, parent, n)}>
                  <IconDots />
                </button>
              </div>
            </div>
            {!req && expanded && tree(n.id, depth + 1)}
          </div>
        );
      });
  }
  const palette = darkMode ? night : day;
  return (
    <ThemeProvider theme={darkMode ? dark : light}>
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
            canLeave={() => {
              if (pending || Object.keys(busy).length) {
                notify('请先完成保存或停止正在发送的请求');
                return false;
              }
              return (
                !(Object.keys(drafts).length || Object.values(attachments).some((a) => a.length)) ||
                confirm('切换工作区将丢弃未保存的修改和附件，是否继续？')
              );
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
          {data && <button onClick={() => showTool('导出 cURL')}>导出 cURL</button>}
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
        <main className="bar">
          {!collapsed && (
            <aside>
              <div className="bar heading">
                <IconCube />
                {history ? 'History' : 'Collections'}
                <i />
                <button
                  title="刷新"
                  onClick={() => {
                    if (!Object.keys(drafts).length || confirm('刷新将放弃未保存的修改，是否继续？'))
                      refresh();
                  }}
                >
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
                        <Method item={{ type: 'http-request', request: drafts[id] || n.data }} />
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
            {active && data ? (
              <Editor
                key={current}
                dark={darkMode}
                files={attachments[current] ?? []}
                setFiles={(files) => setAttachments((all) => ({ ...all, [current]: files }))}
                layers={layersFor(items, active, env?.id ?? null, globals.vars)}
                value={data}
                change={(d) => write((old) => ({ ...old, [current]: d }))}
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
          {Object.keys(drafts).length > 0 && '有未保存的修改'}　Bruno Web
        </footer>
        {notice && <div role="status">{notice}</div>}
        {tool && (
          <Tools
            kind={tool}
            close={() => showTool('')}
            data={data}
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
        {modal && (
          <dialog ref={dialog} onCancel={() => edit(null)}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <div className="bar">
                <h3>
                  {modal.copy ? '另存为' : modal.item || modal.kind === 'global' ? '编辑' : '新建'}
                  {labels[modal.kind]}
                </h3>
                <i />
                <button type="button" title="关闭" onClick={() => edit(null)}>
                  <IconX />
                </button>
              </div>
              {modal.kind === 'request' ? <p>保存位置</p> : <p>{find(modal.parent_id)?.name}</p>}
              {modal.kind === 'request' && (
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
              {modal.kind !== 'request' && (
                <>
                  <p>
                    {modal.kind === 'global'
                      ? '适用于所有集合，同名变量优先使用更具体的范围'
                      : labels[modal.kind] + '变量'}
                  </p>
                  <Pairs variables rows={vars} onChange={setVars} />
                </>
              )}
              <div className="bar controls">
                {modal.item?.kind === 'request' && (
                  <button type="button" disabled={pending} onClick={() => duplicate(modal.item!)}>
                    复制请求
                  </button>
                )}
                {modal.item && (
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
    </ThemeProvider>
  );
}
createRoot(document.getElementById('root')!).render(<App />);

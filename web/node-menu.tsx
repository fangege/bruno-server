import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  IconFilePlus,
  IconFolderPlus,
  IconCode,
  IconPlayerPlay,
  IconCopy,
  IconClipboard,
  IconPencil,
  IconEyeOff,
  IconInfoCircle,
  IconSettings,
  IconTrash,
  IconDatabase,
  IconFiles,
  IconX,
} from '@tabler/icons-react';
import type { Item, Data } from '../model.ts';
import { moduleFiles, moduleVersions, parentsFor, hasScripts, layersFor } from '../variables.ts';
import { ScriptRun, type Runtime } from './scripts.ts';
import type { Result } from './editor.tsx';
import { session } from './dialogs.tsx';

export type Menu = { node: Item; x: number; y: number };
export type Command =
  | 'example'
  | 'examples'
  | 'duplicate'
  | 'request'
  | 'folder'
  | 'js'
  | 'environment'
  | 'script'
  | 'run'
  | 'clone'
  | 'copy'
  | 'paste'
  | 'rename'
  | 'ignore'
  | 'info'
  | 'settings'
  | 'delete';
export const shortcuts: Record<string, Command> = {
  n: 'request',
  d: 'clone',
  c: 'copy',
  v: 'paste',
  r: 'rename',
};
export function NodeMenu({
  menu,
  clipboard,
  close,
  action,
}: {
  menu: Menu;
  clipboard?: Item;
  close: () => void;
  action: (n: Item, c: Command) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { node: n, x, y } = menu;
  useLayoutEffect(() => {
    const el = ref.current!;
    el.style.left = Math.max(6, Math.min(x, innerWidth - el.offsetWidth - 8)) + 'px';
    el.style.top = Math.max(6, Math.min(y, innerHeight - el.offsetHeight - 8)) + 'px';
    el.querySelector('button')?.focus({ preventScroll: true });
    function outside(e: Event) {
      if (!el.contains(e.target as Node)) close();
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', outside, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', close);
    };
  }, [menu]);
  const cmd = (key: Command, title: string, Icon: typeof IconCopy) => {
    const shortcut = Object.keys(shortcuts).find((k) => shortcuts[k] === key);
    return (
      <button role="menuitem" className={key === 'delete' ? 'bad' : ''} onClick={() => action(n, key)}>
        <Icon size={16} />
        {title}
        <i />
        {shortcut && <small>Ctrl+{shortcut.toUpperCase()}</small>}
      </button>
    );
  };
  return (
    <div
      className="nodeMenu"
      ref={ref}
      role="menu"
      aria-label={n.name}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        const buttons = Array.from(ref.current!.querySelectorAll('button'));
        if (e.key === 'Escape') close();
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          buttons[
            (buttons.indexOf(document.activeElement as HTMLButtonElement) +
              (e.key === 'ArrowDown' ? 1 : -1) +
              buttons.length) %
              buttons.length
          ].focus();
        }
        if (e.key === 'Tab') close();
        const key = shortcuts[e.key.toLowerCase()];
        if (n.kind !== 'request' && (e.ctrlKey || e.metaKey) && key) {
          e.preventDefault();
          e.stopPropagation();
          action(n, key);
        }
      }}
    >
      {n.kind === 'request' ? (
        <>
          {cmd('example', '新建 Example', IconFilePlus)}
          {cmd('examples', '管理 Examples', IconFiles)}
          <hr />
          {cmd('duplicate', '复制请求', IconCopy)}
          {cmd('settings', '编辑或删除', IconSettings)}
        </>
      ) : (
        <>
          {cmd('request', '新建请求', IconFilePlus)}
          {cmd('folder', '新建文件夹', IconFolderPlus)}
          {cmd('js', '新建 JS 文件', IconCode)}
          {n.kind === 'collection' && cmd('environment', '新建环境', IconDatabase)}
          {cmd('script', '编辑脚本', IconCode)}
          {cmd('run', '运行', IconPlayerPlay)}
          <hr />
          {cmd('clone', '克隆', IconFiles)}
          {cmd('copy', '复制', IconCopy)}
          {clipboard &&
            cmd('paste', clipboard.kind === 'collection' ? '粘贴到工作区' : '粘贴到此处', IconClipboard)}
          {cmd('rename', '重命名', IconPencil)}
          {cmd('ignore', n.data.ignored ? '取消忽略' : '忽略', IconEyeOff)}
          <hr />
          {cmd('info', '信息', IconInfoCircle)}
          {cmd('settings', '设置', IconSettings)}
          {cmd('delete', '删除', IconTrash)}
        </>
      )}
    </div>
  );
}
type Row = { node: Item; ignored: boolean; chain: Item[] };
function requests(items: Item[], root: Item) {
  const result: Row[] = [];
  function visit(parent: Item) {
    for (const n of items)
      if (n.parent_id === parent.id) {
        if (n.kind === 'folder') visit(n);
        if (n.kind === 'request') {
          const chain = [...parentsFor(items, n.parent_id), n];
          result.push({ node: n, chain, ignored: chain.some((x) => x.data.ignored) });
        }
      }
  }
  visit(root);
  return result;
}
type Props = {
  items: Item[];
  root: Item;
  info: boolean;
  globals: Data['vars'];
  environment: number;
  api: <T>(path: string, method: string, body: unknown, signal?: AbortSignal) => Promise<T>;
  close: () => void;
};
type Outcome = { ok: boolean; detail: string };
export function GroupDialog({ items, root, info, globals, environment, api, close }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const [results, update] = useState<Record<number, Outcome>>({});
  const [current, setCurrent] = useState(0);
  const [stop, setStop] = useState(true);
  const parents = parentsFor(items, root.parent_id);
  const collection = parents[0] ?? root;
  const envs = items.filter((n) => n.parent_id === collection.id && n.kind === 'environment');
  const [envId, setEnv] = useState(environment);
  const env = envs.find((n) => n.id === envId);
  const rows = requests(items, root);
  const enabled = rows.filter((r) => !r.ignored);
  const completed = Object.values(results);
  const passed = completed.filter((r) => r.ok).length;
  useEffect(() => {
    ref.current?.showModal();
    return () => controller.current?.abort();
  }, []);
  async function start() {
    if (controller.current || !enabled.length) return;
    const files = moduleFiles(items, collection.id);
    const scripted = enabled.some((r) => r.chain.some(hasScripts));
    if (
      !confirm(
        '将顺序发送 ' +
          enabled.length +
          ' 个已保存请求，环境为 ' +
          (env?.name ?? '无环境') +
          '。' +
          (scripted && files.length ? '集合包含 ' + files.length + ' 个可加载的 JS 文件。' : '') +
          (scripted ? '包含脚本，可更改目标地址和请求内容，请先核对来源。' : '') +
          '实际业务操作无法撤销，确认运行？',
      )
    )
      return;
    const c = new AbortController();
    controller.current = c;
    setRunning(true);
    update({});
    let vars: Runtime = new Map();
    try {
      for (const { node, chain } of enabled) {
        if (c.signal.aborted) break;
        setCurrent(node.id);
        let outcome: Outcome;
        try {
          const run = new ScriptRun(
            chain.filter(hasScripts),
            node.data,
            layersFor(items, node, env?.id ?? null, globals),
            env?.data.vars ?? [],
            vars,
            c.signal,
            items,
            files,
          );
          await run.phase('preRequest');
          c.signal.throwIfAborted();
          const response = await api<Result>(
            'send',
            'POST',
            {
              requestId: node.id,
              expectedVersion: node.version,
              expectedModules: chain.some(hasScripts) ? moduleVersions(files) : undefined,
              expectedParents: chain.slice(0, -1).map(({ id, version }) => ({ id, version })),
              session,
              environmentId: env?.id ?? null,
              data: run.payload(),
            },
            c.signal,
          );
          await run.phase('postResponse', response);
          await run.phase('tests', response);
          c.signal.throwIfAborted();
          vars = run.vars;
          const errors = [
            ...run.report.errors,
            ...run.report.results
              .filter((t) => !t.passed)
              .map((t) => t.origin + ' ' + t.name + ' ' + t.error),
          ];
          const ok =
            !errors.length &&
            (run.report.results.length > 0 || (response.status >= 200 && response.status < 300));
          outcome = {
            ok,
            detail: [
              response.status + ' · ' + response.duration + ' ms · ' + run.report.results.length + ' 条断言',
              response.warning,
              ...errors,
            ]
              .filter(Boolean)
              .join('\n'),
          };
        } catch (e) {
          outcome = { ok: false, detail: c.signal.aborted ? '已停止' : (e as Error).message };
        }
        update((old) => ({ ...old, [node.id]: outcome }));
        if (!outcome.ok && stop) break;
      }
    } finally {
      controller.current = null;
      setCurrent(0);
      setRunning(false);
    }
  }
  return (
    <dialog className="groupRun" ref={ref} onCancel={(e) => (running ? e.preventDefault() : close())}>
      <div className="bar">
        <h3>
          {info ? '信息' : '运行'} · {root.name}
        </h3>
        <i />
        <button title="关闭" disabled={running} onClick={close}>
          <IconX />
        </button>
      </div>
      <p className="muted">
        {[...parents, root].map((n) => n.name).join(' / ')} · ID {root.id} · v{root.version}
      </p>
      <div className="bar">
        <strong>
          {rows.length} 个请求 · 已忽略 {rows.length - enabled.length}
        </strong>
        <i />
        {!info && (
          <select
            aria-label="运行环境"
            className="box"
            disabled={running}
            value={env?.id ?? 0}
            onChange={(e) => {
              setEnv(Number(e.target.value));
              update({});
            }}
          >
            <option value="0">无环境</option>
            {envs.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {!info && (
        <p className="muted">
          按目录顺序运行已保存版本。使用独立运行时变量和当前
          Cookie，不包含本地草稿或附件。有断言时按断言判定，否则要求 HTTP 2xx。
        </p>
      )}
      <div className="runList">
        {rows.map(({ node, ignored, chain }) => {
          const result = results[node.id];
          return (
            <div key={node.id}>
              <div className="bar">
                <strong>{node.data.method}</strong>
                <span>
                  {chain
                    .slice(chain.indexOf(root) + 1)
                    .map((n) => n.name)
                    .join(' / ')}
                </span>
                <i />
                <b className={result ? (result.ok ? 'ok' : 'bad') : 'muted'}>
                  {ignored
                    ? '已忽略'
                    : current === node.id
                      ? '运行中'
                      : result
                        ? result.ok
                          ? '通过'
                          : '失败'
                        : info
                          ? '#' + node.id
                          : '未运行'}
                </b>
              </div>
              {result && <pre>{result.detail}</pre>}
            </div>
          );
        })}
      </div>
      {!info && (
        <div className="bar controls">
          <label>
            <input
              type="checkbox"
              disabled={running}
              checked={stop}
              onChange={(e) => setStop(e.target.checked)}
            />{' '}
            失败时停止
          </label>
          <i />
          <span>
            {passed} 通过 · {completed.length - passed} 失败
          </span>
          {running ? (
            <button className="bad" onClick={() => controller.current?.abort()}>
              停止
            </button>
          ) : (
            <button className="primary" disabled={!enabled.length} onClick={start}>
              开始运行
            </button>
          )}
        </div>
      )}
    </dialog>
  );
}

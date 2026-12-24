import { CodeDialog } from './code-dialog.tsx';
import { newSession, copyText } from './browser.ts';
import { JsonEditor } from './json.tsx';
export type Attachment = { name: string; file: File };
import { Field, Layers, OpenVariable, focusVariable } from './variables.tsx';
import { useEffect, useState, useRef } from 'react';
import {
  IconTrash,
  IconCopy,
  IconSend,
  IconCode,
  IconDeviceFloppy,
  IconSquare,
  IconWorld,
} from '@tabler/icons-react';
import { executionOrder, sourceLabel, stages, type Stage } from './scripts.ts';
import { methods, type Data, type Item } from '../model.ts';
import { useTheme } from 'styled-components';
export type Result = {
  report?: import('./scripts.ts').Report;
  body: string;
  status: number;
  statusText: string;
  duration: number;
  size: number;
  headers: Record<string, string>;
  warning: string;
};
type Rows = Data['params'];
export function Pairs({
  rows,
  onChange,
  variables = false,
}: {
  variables?: boolean;
  rows: Rows;
  onChange: (v: Rows) => void;
}) {
  const all = [...rows, { enabled: true, name: '', value: '' }];
  function patch(i: number, v: Partial<Rows[number]>) {
    onChange(all.slice(0, Math.max(rows.length, i + 1)).map((row, j) => (j === i ? { ...row, ...v } : row)));
  }
  return (
    <div className={variables ? 'pairs varPairs' : 'pairs'}>
      <div>
        <span />
        <b>Name</b>
        <b>Value</b>
        {variables && <span title="启用后加密保存">敏感</span>}
        <span />
      </div>
      {all.map((row, i) => (
        <div key={i} data-var-row={variables ? i : undefined}>
          <span>
            {i < rows.length && (
              <input
                aria-label="启用"
                type="checkbox"
                checked={row.enabled}
                onChange={(e) => patch(i, { enabled: e.target.checked })}
              />
            )}
          </span>
          {row.stored ? (
            <input value={row.name} readOnly title="修改已加密变量的名称需要重新填写值" />
          ) : (
            <Field placeholder="Name" value={row.name} onValue={(name) => patch(i, { name })} />
          )}
          <Field
            data-var-value={variables || undefined}
            placeholder={row.stored ? '已加密 · 输入新值替换' : 'Value'}
            secret={!!row.secret}
            value={row.value}
            onValue={(value) => patch(i, { value, stored: false })}
          />
          {variables && (
            <span>
              {i < rows.length && (
                <input
                  type="checkbox"
                  aria-label="敏感变量"
                  checked={!!row.secret}
                  disabled={row.stored}
                  onChange={(e) => patch(i, { secret: e.target.checked })}
                />
              )}
            </span>
          )}
          {i < rows.length && (
            <button type="button" title="删除行" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
              <IconTrash />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
function pretty(s: string) {
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}
function Code({ text }: { text: string }) {
  return (
    <pre>
      {text.split(/("(?:[^"\\]|\\.)*"\s*:?|\b(?:true|false|null|-?\d+\.?\d*)\b)/g).map((v, i) =>
        i % 2 ? (
          <span key={i} className={v.endsWith(':') ? 'key' : v.startsWith('"') ? 'str' : 'num'}>
            {v}
          </span>
        ) : (
          v
        ),
      )}
    </pre>
  );
}
const titles = { preRequest: 'Pre Request', postResponse: 'Post Response', tests: 'Tests' };
export function ScriptEditor({
  parents,
  panel,
  value,
  patch,
  dark,
}: {
  parents: Item[];
  panel: 'Script' | 'Tests';
  value: Data;
  patch: (v: Partial<Data>) => void;
  dark: boolean;
}) {
  const [phase, setPhase] = useState<'preRequest' | 'postResponse'>('preRequest');
  const script: Stage = panel === 'Tests' ? 'tests' : phase;
  const preview = useRef<HTMLDialogElement>(null);
  const count = stages.reduce((n, s) => n + executionOrder(parents, s).length, 0);
  return (
    <>
      <div className="bar scriptTools">
        {panel === 'Script' ? (
          <>
            <button
              type="button"
              className={phase === 'preRequest' ? 'active' : ''}
              onClick={() => setPhase('preRequest')}
            >
              Pre Request
            </button>
            <button
              type="button"
              className={phase === 'postResponse' ? 'active' : ''}
              onClick={() => setPhase('postResponse')}
            >
              Post Response
            </button>
          </>
        ) : (
          <strong>Tests · Chai</strong>
        )}
        <i />
        {count > 0 && (
          <button type="button" className="accent" onClick={() => preview.current?.showModal()}>
            继承的脚本 ({count})
          </button>
        )}
        <button
          type="button"
          disabled={!!value[script]}
          onClick={() =>
            patch({
              [script]:
                script === 'tests'
                  ? 'test("HTTP 200", () => {\n  expect(res.getStatus()).to.equal(200);\n});'
                  : script === 'preRequest'
                    ? 'bru.setVar("timestamp", Date.now());'
                    : 'const body = res.getBody();\nif (body?.token) bru.setVar("token", body.token);',
            })
          }
        >
          插入示例
        </button>
      </div>
      <JsonEditor
        key={script}
        script={script}
        dark={dark}
        text={value[script] ?? ''}
        change={(text) => patch({ [script]: text })}
      />

      {count > 0 && (
        <dialog className="inherited" ref={preview}>
          <div className="bar">
            <h3>继承的脚本</h3>
            <i />
            <button type="button" onClick={() => preview.current?.close()}>
              关闭
            </button>
          </div>
          <p>前置脚本和测试从集合向下执行，后置脚本从当前节点向上执行。请在对应集合或文件夹中修改。</p>
          {stages.map((s) => {
            const nodes = executionOrder(parents, s);
            return nodes.length ? (
              <div key={s}>
                <h4>{titles[s]}</h4>
                {nodes.map((n) => (
                  <div key={n.id}>
                    <strong>
                      {sourceLabel(n)} · v{n.version}
                    </strong>
                    <pre>{n.data[s]}</pre>
                  </div>
                ))}
              </div>
            ) : null;
          })}
        </dialog>
      )}
    </>
  );
}
export function GroupConfig({
  value,
  patch,
  dark,
  parents,
  initial,
  children,
}: {
  value: Data;
  patch: (v: Partial<Data>) => void;
  dark: boolean;
  parents: Item[];
  initial: boolean;
  children: React.ReactNode;
}) {
  const [tab, setTab] = useState(initial ? 'Script' : 'Variables');
  return (
    <>
      <div className="nav bar">
        {['Variables', 'Script', 'Tests'].map((t) => (
          <button key={t} type="button" className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t}
            {(t === 'Script' && (value.preRequest || value.postResponse)) ||
            (t === 'Tests' && value.tests) ? (
              <sup>●</sup>
            ) : null}
          </button>
        ))}
      </div>
      {tab === 'Script' || tab === 'Tests' ? (
        <ScriptEditor parents={parents} panel={tab} value={value} patch={patch} dark={dark} />
      ) : (
        children
      )}
    </>
  );
}
import type { Example } from '../model.ts';
type ExampleProps = {
  selectTest: (id?: string) => void;
  examples: Example[];
  exampleId?: string;
  chooseExample: (id?: string) => void;
  saveExamples: (entries: Example[]) => Promise<void>;
};
function RequestVariables({
  layers,
  open,
  children,
}: {
  layers: Rows[];
  open: (name: string) => void;
  children: React.ReactNode;
}) {
  return (
    <Layers.Provider value={layers}>
      <OpenVariable.Provider value={open}>{children}</OpenVariable.Provider>
    </Layers.Provider>
  );
}

export function Editor({
  openVariable,
  selectTest,
  examples,
  exampleId,
  chooseExample,
  saveExamples,
  parents,
  runtime,
  clearRuntime,
  layers,
  dark,
  files,
  setFiles,
  value,
  change,
  save,
  send,
  busy,
  response,
  error,
  dirty,
}: {
  parents: Item[];
  openVariable: (name: string) => void;
  runtime: Rows;
  clearRuntime: () => void;
  dark: boolean;
  files: Attachment[];
  setFiles: (f: Attachment[]) => void;
  layers: Rows[];
  value: Data;
  change: (v: Data) => void;
  save: () => void;
  send: () => void;
  busy: boolean;
  response?: Result;
  error?: string;
  dirty: boolean;
} & ExampleProps) {
  const [filled, setFilled] = useState('');
  const [undo, setUndo] = useState<ReturnType<typeof sampleFields>>();
  function fill(example: Example) {
    if (files.length && !confirm('填充示例将移除当前附件，确定继续？')) return;
    setUndo(undo ?? { headers: value.headers, body: value.body, mode: value.mode, form: value.form });
    const selected = examples.find((x) => x === example);
    selectTest(selected?.id);
    setFilled(selected?.id ?? '');
    if (files.length) setFiles([]);
    patch(sampleFields(example));
    pick(example.mode === 'none' ? 'Headers' : 'Body');
    chooseExample();
  }
  const applied = examples.find(
    (x) =>
      x.id === filled &&
      x.headers === value.headers &&
      x.body === value.body &&
      x.mode === value.mode &&
      ((x.mode !== 'form' && x.mode !== 'multipart') || x.form === value.form),
  );
  useEffect(() => {
    selectTest(applied?.id);
  }, [applied?.id]);
  const report = response?.report;
  const failed = (report?.results.filter((t) => !t.passed).length ?? 0) + (report?.errors.length ?? 0);
  const [showCode, setShowCode] = useState(false);
  const [panel, pick] = useState('Params');
  const requestPane = useRef<HTMLElement>(null);
  // Keep the second click of a double-click from landing on the new dialog.
  const openTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(openTimer.current), []);
  function locateVariable(name: string) {
    window.clearTimeout(openTimer.current);
    const field = document.activeElement;
    openTimer.current = window.setTimeout(() => {
      if (field === document.activeElement) showVariable(name);
    }, 180);
  }
  function showVariable(name: string) {
    const live = runtime.findIndex((r) => r.name === name);
    const index = value.vars.findLastIndex((r) => r.enabled && r.name.trim() === name);
    if (live < 0 && index < 0) return openVariable(name);
    pick('Vars');
    requestAnimationFrame(() => {
      const pane = requestPane.current;
      if (!pane) return;
      if (live < 0) focusVariable(pane, index);
      else pane.querySelectorAll<HTMLElement>('.runtime [tabindex]')[live]?.focus();
    });
  }

  const [view, setView] = useState('Response');
  const [raw, setRaw] = useState(false);
  const [copied, copy] = useState(false);
  const theme = useTheme() as any;
  const patch = (v: Partial<Data>) => change({ ...value, ...v });
  const field = panel === 'Params' ? 'params' : panel === 'Headers' ? 'headers' : 'vars';
  const content = response
    ? view === 'Headers'
      ? Object.entries(response.headers)
          .map(([k, v]) => k + ': ' + v)
          .join('\n')
      : raw || response.body.length > 100000
        ? response.body
        : pretty(response.body)
    : '';
  return (
    <RequestVariables layers={[...layers, value.vars, runtime]} open={locateVariable}>
      <div className="requestBar bar">
        <div className="address bar">
          <select
            aria-label="Method"
            style={{ color: theme.request.methods[value.method.toLowerCase()] }}
            value={value.method}
            onChange={(e) => patch({ method: e.target.value as Data['method'] })}
          >
            {methods.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <Field
            placeholder="Enter URL or {{baseUrl}}/path"
            value={value.url}
            onValue={(url) => patch({ url })}
            onEnter={() => {
              if (!busy) send();
            }}
          />
          <button title="生成代码" aria-label="Generate Code" onClick={() => setShowCode(true)}>
            <IconCode />
          </button>
          <button title="保存 Ctrl+S" className={dirty ? 'accent' : ''} onClick={save}>
            <IconDeviceFloppy />
          </button>
        </div>
        <select
          className="examplesPicker"
          aria-label="Examples"
          title="选择示例填入 Headers 和 Body"
          value={applied?.id ?? ''}
          onChange={(e) => {
            const key = e.target.value;
            if (key === 'restore' && undo) {
              patch(undo);
              setUndo(undefined);
              setFilled('');
              selectTest();
              return;
            }
            const selected = examples.find((v) => v.id === key);
            if (selected) fill(selected);
            else if (key) chooseExample(key);
          }}
        >
          <option value="" disabled>
            Examples{examples.length ? ' (' + examples.length + ')' : ''}
          </option>
          {examples.length > 0 && (
            <optgroup label="填入 Headers 和 Body">
              {examples.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </optgroup>
          )}
          {undo && <option value="restore">恢复填充前内容</option>}
          <option value="new">＋ 当前内容另存为示例</option>
          {examples.length > 0 && <option value="manage">管理示例…</option>}
        </select>
        {exampleId && (
          <ExampleDialog
            key={exampleId}
            entries={examples}
            initial={exampleId}
            dark={dark}
            current={value}
            close={() => chooseExample()}
            choose={chooseExample}
            save={saveExamples}
            fill={fill}
          />
        )}
        <button
          type="button"
          className={busy ? 'sendRequest cancelRequest' : 'sendRequest'}
          title={busy ? '取消' : '发送 Ctrl+Enter'}
          onClick={send}
        >
          {busy ? (
            <IconSquare aria-hidden="true" fill="currentColor" size={14} />
          ) : (
            <IconSend aria-hidden="true" />
          )}
          {busy ? '取消' : '发送'}
        </button>
      </div>
      {showCode && (
        <CodeDialog
          value={{ ...value, vars: [...value.vars, ...runtime] }}
          layers={layers}
          attachments={!!files.length}
          close={() => setShowCode(false)}
        />
      )}
      <div className="split">
        <section ref={requestPane}>
          <div className="bar nav">
            {['Params', 'Body', 'Headers', 'Auth', 'Vars', 'Script', 'Tests'].map((p) => {
              const count =
                p === 'Script'
                  ? Number(!!value.preRequest) + Number(!!value.postResponse)
                  : p === 'Tests'
                    ? Number(!!value.tests)
                    : p === 'Params'
                      ? value.params.length
                      : p === 'Headers'
                        ? value.headers.length
                        : p === 'Vars'
                          ? value.vars.length
                          : p === 'Body'
                            ? Number(value.mode !== 'none')
                            : Number(value.auth === 'bearer' ? !!value.token : value.auth !== 'none');
              return (
                <button key={p} className={panel === p ? 'active' : ''} onClick={() => pick(p)}>
                  {p}
                  {count > 0 && <sup>{count}</sup>}
                </button>
              );
            })}
          </div>
          <div className="inside">
            {panel === 'Script' || panel === 'Tests' ? (
              <>
                <ScriptEditor value={value} patch={patch} dark={dark} panel={panel} parents={parents} />{' '}
              </>
            ) : panel === 'Body' ? (
              <>
                <div className="bar">
                  <select
                    aria-label="Body format"
                    value={value.mode}
                    onChange={(e) => patch({ mode: e.target.value as Data['mode'] })}
                  >
                    <option value="none">No Body</option>
                    <option value="json">JSON</option>
                    <option value="text">Text</option>
                    <option value="form">x-www-form-urlencoded</option>
                    <option value="multipart">Multipart Form</option>
                  </select>
                  {value.mode === 'json' && (
                    <button onClick={() => patch({ body: pretty(value.body) })}>Format</button>
                  )}
                </div>
                {['GET', 'HEAD'].includes(value.method) && value.mode !== 'none' && (
                  <p>当前方法不会发送请求体</p>
                )}
                {value.mode === 'form' || value.mode === 'multipart' ? (
                  <>
                    <Pairs rows={value.form} onChange={(form) => patch({ form })} />
                    {value.mode === 'multipart' && (
                      <>
                        <p>文件 · 最多 20 个，合计 10 MB，仅本次会话有效</p>
                        {files.map((entry, i) => (
                          <div key={i} className="bar file">
                            <input
                              className="box"
                              aria-label="文件字段名"
                              value={entry.name}
                              onChange={(e) =>
                                setFiles(files.map((v, k) => (i === k ? { ...v, name: e.target.value } : v)))
                              }
                            />
                            <span>{entry.file.name}</span>
                            <button
                              title="移除文件"
                              onClick={() => setFiles(files.filter((_, j) => i !== j))}
                            >
                              <IconTrash />
                            </button>
                          </div>
                        ))}
                        <input
                          aria-label="上传文件"
                          type="file"
                          multiple
                          onChange={(e) => {
                            const next = [
                              ...files,
                              ...Array.from(e.target.files ?? [], (file) => ({ name: 'file', file })),
                            ];
                            e.target.value = '';
                            if (next.length > 20 || next.reduce((s, x) => s + x.file.size, 0) > 10485760)
                              return alert('文件不能超过 20 个，合计最多 10 MB');
                            setFiles(next);
                          }}
                        />
                      </>
                    )}
                  </>
                ) : (
                  value.mode !== 'none' && (
                    <JsonEditor
                      plain={value.mode === 'text'}
                      text={value.body}
                      change={(body) => patch({ body })}
                      dark={dark}
                    />
                  )
                )}
              </>
            ) : panel === 'Auth' ? (
              <div className="auth">
                <select
                  className="box"
                  aria-label="认证方式"
                  value={value.auth}
                  onChange={(e) => patch({ auth: e.target.value as Data['auth'] })}
                >
                  <option value="none">No Auth</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="basic">Basic Auth</option>
                  <option value="key">API Key</option>
                </select>
                {value.auth === 'bearer' && (
                  <Field
                    className="box"
                    placeholder="{{token}}"
                    value={value.token}
                    onValue={(token) => patch({ token })}
                    secret
                  />
                )}
                {value.auth === 'basic' && (
                  <>
                    <Field
                      className="box"
                      placeholder="Username"
                      value={value.username}
                      onValue={(username) => patch({ username })}
                    />
                    <Field
                      className="box"
                      placeholder="Password"
                      secret
                      value={value.password}
                      onValue={(password) => patch({ password })}
                    />
                  </>
                )}
                {value.auth === 'key' && (
                  <>
                    <select
                      className="box"
                      aria-label="API Key 位置"
                      value={value.keyLocation}
                      onChange={(e) => patch({ keyLocation: e.target.value as Data['keyLocation'] })}
                    >
                      <option value="header">Header</option>
                      <option value="query">Query</option>
                    </select>
                    <Field
                      className="box"
                      placeholder="Key"
                      value={value.keyName}
                      onValue={(keyName) => patch({ keyName })}
                    />
                    <Field
                      className="box"
                      placeholder="API Key Value"
                      secret
                      value={value.keyValue}
                      onValue={(keyValue) => patch({ keyValue })}
                    />
                  </>
                )}
                {value.auth !== 'none' && (
                  <small className="muted">支持 {'{{token}}'} 变量。保存时凭据将以明文写入数据库。</small>
                )}
              </div>
            ) : (
              <>
                <p>{panel === 'Params' ? 'Query' : panel === 'Vars' ? 'Request Variables' : 'Headers'}</p>
                <Pairs
                  variables={field === 'vars'}
                  rows={value[field]}
                  onChange={(rows) => patch({ [field]: rows })}
                />
                {panel === 'Vars' && (
                  <div className="runtime">
                    <div className="bar">
                      <strong>运行时变量 · {runtime.length}</strong>
                      <i />
                      <button disabled={!runtime.length} onClick={clearRuntime}>
                        清空运行时变量
                      </button>
                    </div>
                    <p className="muted">仅当前标签页、集合和环境有效，刷新或切换工作区后清空。</p>
                    {runtime.map((r) => (
                      <div className="bar" tabIndex={-1} key={r.name}>
                        <code>{'{{' + r.name + '}}'}</code>
                        <i />
                        ••••••
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </section>
        <section>
          <div className="bar nav">
            {['Response', 'Headers'].map((p) => (
              <button key={p} className={view === p ? 'active' : ''} onClick={() => setView(p)}>
                {p}
              </button>
            ))}
            <button className={view === 'report' ? 'active' : ''} onClick={() => setView('report')}>
              测试结果
              {report && (failed || report.results.length || report.logs.length) ? (
                <span className={failed ? 'bad' : 'ok'}>
                  {failed
                    ? failed + ' 失败'
                    : report.results.length
                      ? report.results.length + ' 通过'
                      : '日志'}
                </span>
              ) : null}
            </button>
            <i />
            {response && !busy && (
              <div className="metrics">
                <strong className={response.status < 400 ? 'ok' : 'bad'}>
                  {response.status} {response.statusText}
                </strong>{' '}
                {response.duration} ms · {response.size} B
              </div>
            )}
          </div>
          {busy ? (
            <div className="center">Sending…</div>
          ) : error ? (
            <p className="bad">{error}</p>
          ) : response && view === 'report' ? (
            <div className="scriptReport">
              {report?.errors.map((s, i) => (
                <p key={i} className="bad">
                  {s}
                </p>
              ))}
              {!report?.results.length && !report?.errors.length && (
                <p className="muted">本次请求没有测试断言</p>
              )}
              {report?.results.map((t, i) => (
                <div key={i}>
                  <strong className={t.passed ? 'ok' : 'bad'}>{t.passed ? '通过' : '失败'}</strong>{' '}
                  <small className="muted">{t.origin}</small> {t.name}
                  {t.error && <pre>{t.error}</pre>}
                </div>
              ))}
              {!!report?.logs.length && (
                <>
                  <h4>Console</h4>
                  <pre>{report.logs.join('\n')}</pre>
                </>
              )}
            </div>
          ) : response ? (
            <>
              <div className="bar tools">
                {view === 'Response' && (
                  <button onClick={() => setRaw(!raw)}>{raw ? 'Raw' : 'Pretty'}</button>
                )}
                <i />
                <button
                  title="复制"
                  onClick={async () => {
                    await copyText(content);
                    copy(true);
                    setTimeout(() => copy(false), 1500);
                  }}
                >
                  {copied ? '已复制' : <IconCopy />}
                </button>
              </div>
              {content.length > 100000 || raw || view === 'Headers' ? (
                <pre>{content}</pre>
              ) : /^[\s]*[\[{]/.test(content) ? (
                <JsonEditor dark={dark} text={content} />
              ) : (
                <Code text={content} />
              )}
            </>
          ) : (
            <div className="center muted">
              <IconWorld size={36} />
              <div>发送请求以查看响应</div>
              <kbd>Ctrl + Enter</kbd>
            </div>
          )}
        </section>
      </div>
    </RequestVariables>
  );
}

function sampleFields(v: Data | Example) {
  return {
    headers: v.headers,
    mode: v.mode,
    body: v.mode === 'json' || v.mode === 'text' ? v.body : '',
    form: v.mode === 'form' || v.mode === 'multipart' ? v.form : [],
  };
}
function ExampleDialog({
  entries,
  initial,
  current,
  dark,
  close,
  choose,
  save,
  fill,
}: {
  entries: Example[];
  initial: string;
  current: Data;
  dark: boolean;
  close: () => void;
  choose: (id: string) => void;
  save: ExampleProps['saveExamples'];
  fill: (x: Example) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const existing = initial === 'manage' ? entries[0] : entries.find((x) => x.id === initial);
  const [original] = useState<Example>(
    () => existing ?? { id: newSession(), name: '', description: '', ...sampleFields(current) },
  );
  const [entry, set] = useState(original);
  const [pending, wait] = useState(false);
  const [error, showError] = useState('');
  const changed = entry !== original;
  const patch = (v: Partial<Example>) => set((old) => ({ ...old, ...v }));
  useEffect(() => {
    dialog.current?.showModal();
    if (!existing) dialog.current?.querySelector('input')?.focus();
  }, []);
  function leave() {
    return !pending && (!changed || confirm('放弃尚未保存的示例修改？'));
  }
  async function submit(remove = false) {
    if (pending) return;
    const next = { ...entry, ...sampleFields(entry), name: entry.name.trim() };
    if (remove) {
      if (!confirm('确认删除示例「' + original.name + '」？')) return;
    } else {
      if (!next.name) return showError('请填写示例名称');
      if (entries.some((x) => x.id !== entry.id && x.name === next.name))
        return showError('该请求已有同名示例');
    }
    wait(true);
    try {
      await save(
        remove
          ? entries.filter((x) => x.id !== entry.id)
          : existing
            ? entries.map((x) => (x.id === entry.id ? next : x))
            : [...entries, next],
      );
      close();
    } catch (e) {
      showError((e as Error).message);
      wait(false);
    }
  }
  return (
    <dialog
      className="exampleDialog"
      aria-label="请求示例"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (leave()) close();
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 's') {
          e.preventDefault();
          submit();
        }
      }}
    >
      <div className="bar">
        <h3>{existing ? '编辑 Example' : '新建 Example'}</h3>
        <i />
        {entries.length > 0 && (
          <select
            aria-label="切换示例"
            value={existing?.id ?? 'new'}
            onChange={(e) => {
              if (leave()) choose(e.target.value);
            }}
          >
            {entries.map((x) => (
              <option value={x.id} key={x.id}>
                {x.name}
              </option>
            ))}
            <option value="new">＋ 新建示例</option>
          </select>
        )}
        <button
          onClick={() => {
            if (leave()) close();
          }}
        >
          关闭
        </button>
      </div>
      <div className="exampleContent">
        <input
          className="box"
          placeholder="示例名称"
          maxLength={255}
          value={entry.name}
          onChange={(e) => patch({ name: e.target.value })}
        />
        <input
          className="box"
          placeholder="描述（可选）"
          maxLength={2000}
          value={entry.description}
          onChange={(e) => patch({ description: e.target.value })}
        />
        <div className="bar">
          <strong>Headers</strong>
          <i />
          <button onClick={() => patch(sampleFields(current))}>从当前请求填入</button>
        </div>
        <Pairs rows={entry.headers} onChange={(headers) => patch({ headers })} />
        <div className="bar">
          <strong>Body</strong>
          <i />
          {entry.mode === 'json' && (
            <button onClick={() => patch({ body: pretty(entry.body) })}>Format</button>
          )}
          <select
            aria-label="示例 Body 格式"
            value={entry.mode}
            onChange={(e) => patch({ mode: e.target.value as Data['mode'] })}
          >
            <option value="none">No Body</option>
            <option value="json">JSON</option>
            <option value="text">Text</option>
            <option value="form">x-www-form-urlencoded</option>
            <option value="multipart">Multipart Form</option>
          </select>
        </div>
        {entry.mode === 'json' || entry.mode === 'text' ? (
          <JsonEditor
            text={entry.body}
            dark={dark}
            plain={entry.mode === 'text'}
            change={(body) => patch({ body })}
          />
        ) : entry.mode !== 'none' ? (
          <Pairs rows={entry.form} onChange={(form) => patch({ form })} />
        ) : null}
        <div className="bar">
          <strong>Tests · Example</strong>
          <small>在请求断言之后执行</small>
        </div>
        <JsonEditor
          script="Example Tests"
          dark={dark}
          text={entry.tests ?? ''}
          change={(tests) => patch({ tests })}
        />
      </div>
      <p className={error ? 'bad' : 'muted'}>
        {error || '示例单独保存，工作区内可见。敏感值请使用变量。文件附件不会保存。'}
      </p>
      <div className="bar">
        {existing && (
          <button className="bad" disabled={pending} onClick={() => submit(true)}>
            删除示例
          </button>
        )}
        <i />
        <button
          disabled={pending}
          onClick={() => {
            if (!changed || confirm('仅填入当前请求，示例修改不会保存。继续？')) fill(entry);
          }}
        >
          填入请求
        </button>
        <button className="primary" disabled={pending} onClick={() => submit()}>
          保存示例
        </button>
      </div>
    </dialog>
  );
}

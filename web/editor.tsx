import { CodeDialog } from './code-dialog.tsx';
import { copyText } from './browser.ts';
import { JsonEditor } from './json.tsx';
export type Attachment = { name: string; file: File };
import { Field, Layers } from './variables.tsx';
import { useState } from 'react';
import {
  IconTrash,
  IconCopy,
  IconSend,
  IconCode,
  IconDeviceFloppy,
  IconSquare,
  IconWorld,
} from '@tabler/icons-react';
import { methods, type Data } from '../model.ts';
import { useTheme } from 'styled-components';
export type Result = {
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
        <div key={i}>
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
export function Editor({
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
}) {
  const [showCode, setShowCode] = useState(false);
  const [panel, pick] = useState('Params');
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
    <Layers.Provider value={[...layers, value.vars]}>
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
          value={value}
          layers={layers}
          attachments={!!files.length}
          close={() => setShowCode(false)}
        />
      )}
      <div className="split">
        <section>
          <div className="bar nav">
            {['Params', 'Body', 'Headers', 'Auth', 'Vars'].map((p) => {
              const count =
                p === 'Params'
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
            {panel === 'Body' ? (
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
    </Layers.Provider>
  );
}

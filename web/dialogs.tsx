import { copyText, newSession } from './browser.ts';
import { useEffect, useRef, useState } from 'react';
import type { Data } from '../model.ts';
import { IconX } from '@tabler/icons-react';
export const session = sessionStorage.brunoSession ?? (sessionStorage.brunoSession = newSession());
type Cookie = { domain: string; path: string; key: string; secure: boolean; httpOnly: boolean };
type Api = <T>(path: string, method: string, body: unknown) => Promise<T>;
export function Tools({
  kind,
  close,
  api,
  data,
  apply,
  imported,
}: {
  kind: string;
  close: () => void;
  api: Api;
  data?: Data;
  apply: (d: Data) => void;
  imported: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [entries, list] = useState<Cookie[]>([]);
  const [files, select] = useState<File[]>([]);
  const [pending, setPending] = useState(false);
  const [error, report] = useState('');
  async function run(fn: () => Promise<void>) {
    setPending(true);
    report('');
    try {
      await fn();
    } catch (e) {
      report((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  function cookies(action: string, c?: Cookie) {
    return run(async () => {
      list(await api<Cookie[]>('cookies', 'POST', { session, action, ...c, url, cookie: text }));
      setText('');
    });
  }
  useEffect(() => {
    dialog.current!.showModal();
    if (kind === 'Cookies') cookies('list');
    if (kind === '导出 cURL' && data)
      run(async () => setText((await api<{ text: string }>('curl', 'POST', { data })).text));
  }, []);
  return (
    <dialog className="panel" ref={dialog} onCancel={close}>
      <div className="bar">
        <h3>{kind}</h3>
        <i />
        <button title="关闭" onClick={close}>
          <IconX />
        </button>
      </div>
      {kind === 'Cookies' ? (
        <>
          <p>Cookie 按工作区和浏览器会话隔离。服务重启后保留，闲置 24 小时自动清理。</p>
          {entries.map((c, k) => (
            <div className="bar file" key={k}>
              <span>
                {c.key} · {c.domain}
                {c.path} {c.secure ? 'Secure' : ''} {c.httpOnly ? 'HttpOnly' : ''}
              </span>
              <i />
              <button disabled={pending} onClick={() => cookies('remove', c)}>
                删除
              </button>
            </div>
          ))}
          <input
            className="box"
            placeholder="https://example.org"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <input
            className="box"
            placeholder="sid=value; Path=/"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="bar controls">
            <button
              className="bad"
              disabled={pending || !entries.length}
              onClick={() => {
                if (confirm('清空此会话的所有 Cookie？')) cookies('clear');
              }}
            >
              全部清空
            </button>
            <i />
            <button className="primary" disabled={pending || !url || !text} onClick={() => cookies('set')}>
              添加或更新
            </button>
          </div>
        </>
      ) : kind === '导入集合' ? (
        <>
          <p>
            选择 Postman v2 / Bruno JSON，或选择包含 .bru 文件的 Bruno
            集合目录。将创建新集合，不执行脚本。导入前请移除明文凭据。
          </p>
          <p>集合文件</p>
          <input type="file" accept=".json,.bru" onChange={(e) => select(Array.from(e.target.files ?? []))} />
          <p>Bruno 目录</p>
          <input
            type="file"
            multiple
            {...{ webkitdirectory: 'true' }}
            onChange={(e) =>
              select(
                Array.from(e.target.files ?? []).filter(
                  (f) =>
                    (f.name.endsWith('.bru') || f.name === 'bruno.json') &&
                    !/(^|\/)(node_modules|\.git)\//.test(f.webkitRelativePath),
                ),
              )
            }
          />
          <div className="bar controls">
            {files.length} 个文件
            <i />
            <button
              className="primary"
              disabled={!files.length || pending}
              onClick={() =>
                run(async () => {
                  if (files.length > 1000 || files.reduce((n, f) => n + f.size, 0) > 10 * 1024 * 1024)
                    throw Error('最多 1000 个文件，共 10 MB');
                  await api(
                    'import',
                    'POST',
                    await Promise.all(
                      files.map(async (f) => ({
                        path: f.webkitRelativePath || f.name,
                        text: await f.text(),
                      })),
                    ),
                  );
                  await imported();
                  close();
                })
              }
            >
              导入为新集合
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            {kind === '导出 cURL'
              ? '保留变量占位符，不含附件或会话 Cookie。请检查正文和 URL 中的敏感信息。'
              : '仅解析命令，不会执行。将创建一个新的请求。'}
          </p>
          <textarea
            placeholder="curl https://example.org"
            value={text}
            readOnly={kind === '导出 cURL'}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="bar controls">
            <i />
            <button
              className="primary"
              disabled={pending || !text}
              onClick={() =>
                run(async () => {
                  if (kind === '导出 cURL') await copyText(text);
                  else apply(await api<Data>('curl', 'POST', { text }));
                  close();
                })
              }
            >
              {kind === '导出 cURL' ? '复制命令' : '下一步'}
            </button>
          </div>
        </>
      )}
      {error && <p className="bad">{error}</p>}
    </dialog>
  );
}

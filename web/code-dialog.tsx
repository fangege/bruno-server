import { useState, useRef, useEffect, useMemo } from 'react';
import { IconCopy, IconCheck, IconX } from '@tabler/icons-react';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import python from 'highlight.js/lib/languages/python';
import javascript from 'highlight.js/lib/languages/javascript';
import { formats, generate, type Language } from './generate.ts';
import { copyText } from './browser.ts';
import type { Data } from '../model.ts';

hljs.registerLanguage('shell', bash);
hljs.registerLanguage('python', python);
hljs.registerLanguage('javascript', javascript);
export function CodeDialog({
  value,
  layers,
  attachments,
  close,
}: {
  value: Data;
  layers: Data['vars'][];
  attachments: boolean;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [language, choose] = useState<Language>('Shell');
  const [format, select] = useState('curl');
  const [expand, toggle] = useState(true);
  const [message, notify] = useState('');
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  useEffect(() => {
    if (message) {
      const t = setTimeout(() => notify(''), 2000);
      return () => clearTimeout(t);
    }
  }, [message]);
  const result = useMemo(() => {
    try {
      const { code, notes } = generate(value, layers, format, expand, attachments);
      const html =
        code.length <= 100000 ? hljs.highlight(code, { language: language.toLowerCase() }).value : null;
      return { code, notes, html };
    } catch (e) {
      return { code: '', notes: [(e as Error).message], html: null };
    }
  }, [value, layers, format, expand, attachments, language]);
  return (
    <dialog className="codeDialog" aria-labelledby="codeTitle" ref={ref} onCancel={close}>
      <div className="bar codeHeading">
        <h3 id="codeTitle">Generate Code</h3>
        <i />
        <button title="关闭" onClick={close}>
          <IconX />
        </button>
      </div>
      <div className="bar codeOptions">
        <select
          className="box"
          aria-label="代码语言"
          value={language}
          onChange={(e) => {
            const lang = e.target.value as Language;
            choose(lang);
            select(formats[lang][0]);
            notify('');
          }}
        >
          {Object.keys(formats).map((lang) => (
            <option key={lang}>{lang}</option>
          ))}
        </select>
        {formats[language].map((f) => (
          <button
            key={f}
            aria-pressed={format === f}
            onClick={() => {
              select(f);
              notify('');
            }}
          >
            {f}
          </button>
        ))}
        <i />
        <label>
          <input
            type="checkbox"
            checked={expand}
            onChange={(e) => {
              toggle(e.target.checked);
              notify('');
            }}
          />
          Interpolate Variables
        </label>
      </div>
      <div className="snippet">
        {result.code && (
          <button
            className="copySnippet"
            title="复制代码"
            onClick={async () => {
              try {
                await copyText(result.code);
                notify('已复制');
              } catch {
                notify('请手动复制');
              }
            }}
          >
            {message}
            {message === '已复制' ? <IconCheck /> : <IconCopy />}
          </button>
        )}
        {result.code ? (
          <div className="codeScroll">
            <pre aria-hidden="true" className="codeNumbers">
              {result.code
                .split('\n')
                .map((_, i) => i + 1)
                .join('\n')}
            </pre>
            <pre aria-label="生成的代码">
              {result.html === null ? (
                <code>{result.code}</code>
              ) : (
                <code dangerouslySetInnerHTML={{ __html: result.html }} />
              )}
            </pre>
          </div>
        ) : (
          <p role="alert">{result.notes[0]}</p>
        )}
      </div>
      <div className="codeNotes">
        {result.code && result.notes.map((n) => <span key={n}>{n}</span>)}
        <span>复制前请检查 URL、请求头和正文中的私密信息。不会包含会话 Cookie。</span>
      </div>
    </dialog>
  );
}

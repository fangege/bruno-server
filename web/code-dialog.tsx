import { useState, useRef, useEffect, useMemo } from 'react';
import { IconCopy, IconCheck, IconX } from '@tabler/icons-react';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import python from 'highlight.js/lib/languages/python';
import javascript from 'highlight.js/lib/languages/javascript';
import { targetId } from './snippets.ts';
import c from 'highlight.js/lib/languages/c';
import clojure from 'highlight.js/lib/languages/clojure';
import crystal from 'highlight.js/lib/languages/crystal';
import csharp from 'highlight.js/lib/languages/csharp';
import go from 'highlight.js/lib/languages/go';
import http from 'highlight.js/lib/languages/http';
import java from 'highlight.js/lib/languages/java';
import kotlin from 'highlight.js/lib/languages/kotlin';
import objectivec from 'highlight.js/lib/languages/objectivec';
import ocaml from 'highlight.js/lib/languages/ocaml';
import php from 'highlight.js/lib/languages/php';
import powershell from 'highlight.js/lib/languages/powershell';
import r from 'highlight.js/lib/languages/r';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import swift from 'highlight.js/lib/languages/swift';
import { formats, generate } from './generate.ts';
import { copyText } from './browser.ts';
import type { Data } from '../model.ts';

for (const [name, lang] of Object.entries({
  c,
  clojure,
  crystal,
  csharp,
  go,
  http,
  java,
  kotlin,
  ocaml,
  php,
  powershell,
  r,
  ruby,
  rust,
  swift,
  shell: bash,
  objc: objectivec,
  node: javascript,
}))
  hljs.registerLanguage(name, lang);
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
  const [language, choose] = useState('Shell');
  const [format, select] = useState('curl');
  const [expand, toggle] = useState(true);
  const [showCredentials, reveal] = useState(false);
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
      const generated = generate(value, layers, language, format, expand, attachments, showCredentials);
      const { code } = generated;
      const html =
        code.length <= 100000 ? hljs.highlight(code, { language: targetId(language) }).value : null;
      return { ...generated, html };
    } catch (e) {
      return {
        code: '',
        notes: [(e as Error).message],
        html: null,
        hasTemplates: true,
        hasCredentials: showCredentials,
      };
    }
  }, [value, layers, format, expand, attachments, language, showCredentials]);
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
            const lang = e.target.value;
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
        {(result.hasCredentials || showCredentials) && (
          <label title="仅显示当前草稿中的明文凭据，复制代码也会包含这些值">
            <input
              type="checkbox"
              checked={showCredentials}
              onChange={(e) => {
                reveal(e.target.checked);
                notify('');
              }}
            />
            显示明文凭据
          </label>
        )}
        {!result.hasTemplates && <span className="muted">当前请求未引用变量</span>}
        <label>
          <input
            type="checkbox"
            disabled={!result.hasTemplates}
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
        <span>
          {showCredentials
            ? '已允许显示明文凭据，复制前请检查敏感信息。'
            : '复制前请检查 URL、请求头和正文中的私密信息。'}
          不会包含会话 Cookie。
        </span>
      </div>
    </dialog>
  );
}

import type { Data } from '../model.ts';
import { resolver } from '../variables.ts';

import { formats, convert, targetId } from './snippets.ts';
export { formats };
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
const literal = (s: string) => JSON.stringify(s);
const sensitive = /authorization|cookie|token|secret|password|api[-_]?key|^key$/i;
const template = /^{{[^{}]+}}$/;
const encoded = (s: string) =>
  s
    .split(/({{[^{}]+}})/)
    .map((part) => (template.test(part) ? part : encodeURIComponent(part).replaceAll('%20', '+')))
    .join('');
export function generate(
  d: Data,
  layers: Data['vars'][],
  language: string,
  format: string,
  expand: boolean,
  attachments = false,
  showCredentials = false,
) {
  let hasTemplates = false;
  let hasCredentials = false;
  const containsVariable = /{{[^{}]+}}/;
  const notes = new Set<string>();
  const warn = (msg: string) => notes.add(msg);
  const redact = () => {
    warn('部分凭据已隐藏。加密变量和运行时变量不能导出明文。');
    return '<redacted>';
  };
  const variables = resolver(
    [...layers, d.vars].map((rows) =>
      rows.map((r) => (r.secret || r.stored ? { ...r, value: '<redacted>' } : r)),
    ),
    (name) => {
      warn('未定义的变量保留为占位符。');
      return '{{' + name + '}}';
    },
  );
  const text = (s: string) => {
    if (containsVariable.test(s)) hasTemplates = true;
    if (!expand) return s;
    const result = variables.interpolate(s);
    if (result.includes('<redacted>')) redact();
    return result;
  };
  // A credential can contain both literal secrets and template references.
  // Keep only placeholders and known syntax unless the user opts into plaintext.
  function credential(s: string, cookie = false, resolved = false): string {
    hasCredentials = true;
    if (containsVariable.test(s)) hasTemplates = true;
    if (showCredentials) return resolved ? s : text(s);
    if (expand || !containsVariable.test(s)) return redact();
    const mask = (part: string) => {
      const prefix = (cookie ? /^\s*[\w.-]+=\s*/ : /^(?:Bearer|Basic)\s+/i).exec(part)?.[0] ?? '';
      return (
        prefix +
        part
          .slice(prefix.length)
          .split(/({{[^{}]+}})/)
          .map((v) => (!v || template.test(v) ? v : redact()))
          .join('')
      );
    };
    return cookie ? s.split(/;\s*/).map(mask).join('; ') : mask(s);
  }
  const pairs = (rows: Data['vars'], protect = false) =>
    rows
      .filter((r) => r.enabled && r.name)
      .map((r) => {
        const name = text(r.name).trim();
        const value =
          r.secret || r.stored
            ? redact()
            : protect && sensitive.test(name)
              ? credential(r.value, name.toLowerCase() === 'cookie')
              : text(r.value);
        return [name, value] as [string, string];
      });
  let url = text(d.url).trim();
  if (!url) throw Error('请先填写请求地址');
  if (!/^(https?:\/\/|{{[^{}]+}})/i.test(url) || /[\r\n]/.test(url))
    throw Error('请填写 HTTP(S) 地址或使用变量');
  url = url.replace(/(https?:\/\/)[^/?#\s]*@/i, (_, prefix) => prefix + redact() + '@');
  const base = url.split('#')[0];
  const split = base.indexOf('?');
  const params =
    split < 0
      ? []
      : base
          .slice(split + 1)
          .split('&')
          .filter(Boolean)
          .map((part) => {
            const i = part.indexOf('=');
            if (i < 0) return part;
            let name = part.slice(0, i);
            try {
              name = decodeURIComponent(name);
            } catch {}
            return sensitive.test(name)
              ? part.slice(0, i + 1) + credential(part.slice(i + 1), false, true)
              : part;
          });
  url = split < 0 ? base : base.slice(0, split);
  const query = pairs(d.params, true);
  const headers = new Map<string, [string, string]>();
  function header(name: string, value: string) {
    if ((!/^[a-z0-9!#$%&'*+.^_|`~-]+$/i.test(name) && !template.test(name)) || /[\r\n]/.test(value))
      throw Error('请求头格式有误');
    const key = name.toLowerCase();
    if (
      [
        'host',
        'content-length',
        'transfer-encoding',
        'connection',
        'proxy-authorization',
        'upgrade',
        'expect',
      ].includes(key)
    )
      throw Error('不支持此请求头：' + name);
    headers.set(key, [name, value]);
  }
  for (const [k, v] of pairs(d.headers, true)) header(k, v);
  if (d.auth === 'bearer' && d.token) header('Authorization', 'Bearer ' + credential(d.token));
  if (d.auth === 'basic') header('Authorization', 'Basic ' + redact());
  if (d.auth === 'key') {
    const key = text(d.keyName).trim();
    const value = credential(d.keyValue);
    if (d.keyLocation === 'header') header(key, value);
    else {
      for (let i = query.length - 1; i >= 0; i--) if (query[i][0] === key) query.splice(i, 1);
      for (let i = params.length - 1; i >= 0; i--)
        if (params[i].split('=')[0] === encoded(key)) params.splice(i, 1);
      query.push([key, value]);
    }
  }
  params.push(...query.map(([k, v]) => encoded(k) + '=' + encoded(v)));
  if (params.length) url += '?' + params.join('&');
  const multipart = d.mode === 'multipart';
  const form = multipart || d.mode === 'form' ? pairs(d.form, true) : [];
  const body =
    d.mode === 'form'
      ? form.map(([k, v]) => encoded(k) + '=' + encoded(v)).join('&')
      : d.mode === 'text' || d.mode === 'json'
        ? text(d.body)
        : '';
  if (multipart) {
    headers.delete('content-type');
    if (attachments) warn('未包含本地附件，请手动添加文件。');
  } else if (d.mode === 'form') header('Content-Type', 'application/x-www-form-urlencoded');
  else if (body && !headers.has('content-type'))
    header('Content-Type', d.mode === 'json' ? 'application/json' : 'text/plain; charset=utf-8');
  const { method } = d;
  if ((body || multipart) && ['GET', 'HEAD'].includes(method)) warn('Web 发送时会忽略 GET / HEAD 请求体。');
  const h = [...headers.values()];
  const lines = h.map(([n, v]) => n + ': ' + v);
  const obj = JSON.stringify(Object.fromEntries(h), null, 2);
  const join = (parts: string[]) => parts.join(' ' + String.fromCharCode(92) + '\n  ');
  let code = '';
  const target = targetId(language);
  const custom =
    (target === 'shell' && (!multipart || format === 'curl')) ||
    (target === 'javascript' && ['fetch', 'axios'].includes(format)) ||
    (target === 'python' && format === 'requests');
  if (!custom) {
    code = convert(target, format, method, url, h, d.mode, form, body);
  } else if (format === 'curl') {
    code = join([
      'curl --request ' + method,
      '--url ' + quote(url),
      ...lines.map((l) => '--header ' + quote(l)),
      ...(multipart ? form : []).map(([k, v]) => '--form-string ' + quote(k + '=' + v)),
      ...(body ? ['--data-raw ' + quote(body)] : []),
    ]);
  } else if (format === 'httpie') {
    code = join([
      'http --ignore-stdin' + (body ? ' --raw=' + quote(body) : '') + ' -- ' + method + ' ' + quote(url),
      ...h.map(([n, v]) => quote(n + ':' + v)),
    ]);
  } else if (format === 'wget') {
    code = join([
      'wget -O - --method=' + method,
      ...lines.map((l) => '--header=' + quote(l)),
      ...(body ? ['--body-data=' + quote(body)] : []),
      '-- ' + quote(url),
    ]);
  } else if (format === 'requests') {
    const extra = multipart
      ? ',\n    files=[' +
        form.map(([k, v]) => '(' + literal(k) + ', (None, ' + literal(v) + '))').join(', ') +
        ']'
      : body
        ? ',\n    data=' + literal(body) + '.encode("utf-8")'
        : '';
    code =
      'import requests\n\nresponse = requests.request(\n    ' +
      literal(method) +
      ',\n    ' +
      literal(url) +
      ',\n    headers=' +
      obj.replaceAll('\n', '\n    ') +
      extra +
      ',\n    timeout=30,\n    allow_redirects=False,\n)\nprint(response.status_code, response.text)';
  } else {
    const axios = format === 'axios';
    const skip = !axios && ['GET', 'HEAD'].includes(method);
    if (skip && (body || multipart)) warn('fetch 不支持该方法的请求体，代码中已省略。');
    const setup =
      multipart && !skip
        ? 'const form = new FormData();\n' +
          form.map(([k, v]) => 'form.append(' + literal(k) + ', ' + literal(v) + ');').join('\n') +
          '\n\n'
        : '';
    const payload =
      skip || (!body && !multipart)
        ? ''
        : (axios ? '  data: ' : '  body: ') + (multipart ? 'form' : literal(body)) + ',\n';
    code =
      (axios ? 'import axios from "axios";\n\n' : '') +
      setup +
      'const response = await ' +
      (axios ? 'axios({\n  url: ' + literal(url) + ',' : 'fetch(' + literal(url) + ', {') +
      '\n  method: ' +
      literal(method) +
      ',\n  headers: ' +
      obj.replaceAll('\n', '\n  ') +
      ',\n' +
      payload +
      '});\nconsole.log(response.status, ' +
      (axios ? 'response.data' : 'await response.text()') +
      ');';
  }
  return { code, notes: [...notes], hasTemplates, hasCredentials };
}

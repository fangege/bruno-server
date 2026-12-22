import { parse } from 'shell-quote';
import { empty, data, Problem, type Data } from './model.ts';
export function parseCurl(text: string) {
  const tokens = parse(text.trim().replace(/\\\r?\n/g, ' '), (k) => '$' + k);
  if (tokens.shift() !== 'curl' || tokens.some((t) => typeof t !== 'string'))
    throw new Problem('仅支持一条 cURL 命令');
  const args = tokens as string[];
  const d: Data = { ...empty, headers: [], form: [] };
  let method = '';
  const take = () => {
    const x = args.shift();
    if (x === undefined) throw new Problem('cURL 参数不完整');
    return x;
  };
  while (args.length) {
    const arg = take();
    if (arg === '-X' || arg === '--request') method = take().toUpperCase();
    else if (arg === '-H' || arg === '--header') {
      const h = take(),
        i = h.indexOf(':');
      if (i < 1) throw new Problem('请求头格式有误');
      const name = h.slice(0, i).trim();
      if (!/^(content-length|host|connection|accept-encoding)$/i.test(name))
        d.headers.push({ name, value: h.slice(i + 1).trim(), enabled: true });
    } else if (['--data', '--data-raw', '--data-binary', '-d', '--json'].includes(arg)) {
      const body = take();
      if (body.startsWith('@') && arg !== '--data-raw')
        throw new Problem('不读取本地文件，请在 Body 手动添加文件');
      d.body += (d.body ? '&' : '') + body;
      d.mode = arg === '--json' || /^\s*[\[{]/.test(body) ? 'json' : 'text';
    } else if (arg === '--data-urlencode') {
      const field = take(),
        i = field.indexOf('=');
      if (i < 1) throw new Problem('需要 name=value');
      d.mode = 'form';
      d.form.push({ name: field.slice(0, i), value: field.slice(i + 1), enabled: true });
    } else if (arg === '-F' || arg === '--form' || arg === '--form-string') {
      const field = take(),
        i = field.indexOf('=');
      if (i < 1 || (arg !== '--form-string' && /^[@<]/.test(field.slice(i + 1))))
        throw new Problem('请在 Body 手动添加文件');
      d.mode = 'multipart';
      d.form.push({ name: field.slice(0, i), value: field.slice(i + 1), enabled: true });
    } else if (arg === '-u' || arg === '--user') {
      const [u, ...p] = take().split(':');
      d.auth = 'basic';
      d.username = u;
      d.password = p.join(':');
    } else if (arg === '-b' || arg === '--cookie') {
      d.headers.push({ name: 'Cookie', value: take(), enabled: true });
    } else if (arg === '--url') d.url = take();
    else if (['--location', '-L', '--compressed', '-s', '--silent'].includes(arg)) continue;
    else if (!arg.startsWith('-') && !d.url) d.url = arg;
    else throw new Problem('存在不支持的 cURL 参数或多个地址');
  }
  if (!d.url) throw new Problem('缺少 URL');
  return data.parse({ ...d, method: method || (d.mode === 'none' ? 'GET' : 'POST') });
}
export function exportCurl(d: Data) {
  const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  const safe = (s: string) => (/^{{[^{}]+}}$/.test(s) ? s : '<redacted>');
  const rows = d.params.filter((r) => r.enabled && r.name);
  if (d.auth === 'key' && d.keyLocation === 'query')
    rows.push({ name: d.keyName, value: safe(d.keyValue), enabled: true });
  const query = rows
    .map(
      (r) =>
        encodeURIComponent(r.name) +
        '=' +
        (/token|password|secret|key/i.test(r.name)
          ? safe(r.value)
          : encodeURIComponent(r.value).replaceAll('%7B', '{').replaceAll('%7D', '}')),
    )
    .join('&');
  const url = d.url.replace(/([?&][^=&]*(?:key|password|secret|token)[^=&]*=)[^&]*/gi, '$1<redacted>');
  const args = ['curl', '-X', d.method, quote(url + (query ? (url.includes('?') ? '&' : '?') + query : ''))];
  const header = (k: string, v: string) => args.push('-H', quote(k + ': ' + v));
  for (const row of d.headers)
    if (row.enabled && row.name)
      header(row.name, /auth|cookie|token|secret|key/i.test(row.name) ? safe(row.value) : row.value);
  if (d.auth === 'bearer' && d.token) header('Authorization', 'Bearer ' + safe(d.token));
  if (d.auth === 'basic') args.push('-u', quote(d.username + ':' + safe(d.password)));
  if (d.auth === 'key' && d.keyLocation === 'header') header(d.keyName, safe(d.keyValue));
  if (!['GET', 'HEAD'].includes(d.method)) {
    if (d.mode === 'multipart' || d.mode === 'form') {
      for (const r of d.form)
        if (r.enabled && r.name)
          args.push(
            d.mode === 'multipart' ? '--form-string' : '--data-urlencode',
            quote(r.name + '=' + r.value),
          );
    } else if (d.mode !== 'none') {
      if (d.mode === 'json' && !d.headers.some((h) => h.enabled && h.name.toLowerCase() === 'content-type'))
        header('Content-Type', 'application/json');
      args.push('--data-raw', quote(d.body));
    }
  }
  return args.join(' ');
}

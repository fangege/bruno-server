// Use only the browser-compatible client converters. The HAR loader imports Node streams.
import { targets, type TargetId } from 'httpsnippet/dist/targets/targets.js';
import type { Request } from 'httpsnippet';
import { reducer } from 'httpsnippet/dist/helpers/reducer.js';
import type { Data } from '../model.ts';

const all = [targets.shell, ...Object.values(targets).filter((t) => t !== targets.shell)];
export const formats = Object.fromEntries(
  all.map((t) => {
    const clients = Object.keys(t.clientsById);
    const first = ({ javascript: 'fetch', python: 'requests' } as Record<string, string>)[t.info.key];
    if (first) clients.unshift(...clients.splice(clients.indexOf(first), 1));
    return [t.info.title, clients];
  }),
);
export function targetId(language: string): TargetId {
  const target = all.find((t) => t.info.title === language);
  if (!target) throw Error('不支持的代码语言');
  return target.info.key;
}

type Pair = [string, string];
function fields(rows: Pair[]) {
  return rows.map(([name, value]) => ({ name, value }));
}
export function convert(
  target: TargetId,
  client: string,
  method: Data['method'],
  fullUrl: string,
  h: Pair[],
  mode: Data['mode'],
  form: Pair[],
  body: string,
) {
  const converter = targets[target].clientsById[client];
  if (!converter?.convert) throw Error('不支持的客户端');
  // Preserve placeholders verbatim, even for a variable used as host, scheme or port.
  const split = fullUrl.indexOf('?');
  const url = split < 0 ? fullUrl : fullUrl.slice(0, split);
  const search = split < 0 ? '' : fullUrl.slice(split + 1);
  const [, scheme, host, pathname] = /^(?:(https?:)\/\/)?([^/]+)(\/.*)?$/i.exec(url) ?? [];
  if (!host) throw Error('请检查地址和环境变量');
  const [, hostname, port] = /^(\[[^\]]+\]|[^:]+)(?::(.+))?$/.exec(host) ?? [];
  const queryString = fields([...new URLSearchParams(search)]);
  const query = { ...queryString.reduce(reducer, Object.create(null)) };
  const headers = fields(h);
  const headersObj = Object.fromEntries(h);
  const allHeaders = { ...headersObj };
  const postData: Request['postData'] = {
    mimeType: !body ? 'application/octet-stream' : mode === 'json' ? 'application/json' : 'text/plain',
  };
  if (body) postData.text = body;
  if (mode === 'json' && body) {
    try {
      postData.jsonObj = JSON.parse(body);
    } catch {
      postData.mimeType = 'text/plain';
    }
  }
  if (mode === 'form' || mode === 'multipart') {
    postData.params = fields(form);
    postData.paramsObj = { ...fields(form).reduce(reducer, Object.create(null)) };
    if (mode === 'form') postData.mimeType = 'application/x-www-form-urlencoded';
    else {
      const boundary = '----BrunoWebFormBoundary';
      postData.mimeType = 'multipart/form-data';
      postData.boundary = boundary;
      postData.text =
        form
          .map(
            ([k, v]) =>
              '--' +
              boundary +
              '\r\nContent-Disposition: form-data; name="' +
              k.replaceAll('"', '%22').replaceAll('\r', '%0D').replaceAll('\n', '%0A') +
              '"\r\n\r\n' +
              v +
              '\r\n',
          )
          .join('') +
        '--' +
        boundary +
        '--\r\n';
      allHeaders['Content-Type'] = headersObj['Content-Type'] = 'multipart/form-data; boundary=' + boundary;
    }
  }
  const bodySize = new TextEncoder().encode(postData.text || '').length;
  if (target === 'http' && bodySize) allHeaders['content-length'] = String(bodySize);
  const uriObj = {
    protocol: scheme || 'https:',
    host,
    hostname: hostname || host,
    port: port ?? null,
    pathname: pathname || '/',
    path: (pathname || '/') + (search ? '?' + search : ''),
    href: fullUrl,
    auth: null,
    slashes: true,
    hash: null,
    search,
    query,
  };
  const req: Request = {
    url,
    fullUrl,
    uriObj,
    method,
    httpVersion: 'HTTP/1.1',
    headers,
    headersObj,
    allHeaders,
    queryString,
    queryObj: query,
    cookies: [],
    cookiesObj: {},
    postData,
    bodySize,
    headersSize: -1,
  };
  const code = converter.convert(req);
  if (!code?.trim()) throw Error('无法生成该格式，请检查请求配置');
  return code;
}

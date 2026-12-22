import { randomUUID } from 'node:crypto';
import { resolver } from './variables.ts';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Problem, type Data } from './model.ts';

export type Upload = { name: string; filename: string; bytes: string };
export function prepare(input: Data, layers: Data['vars'][], files: Upload[] = []) {
  const { interpolate } = resolver([...layers, input.vars]);
  let url: URL;
  const raw = interpolate(input.url);
  try {
    url = new URL(raw);
  } catch {
    throw new Problem('请填写完整的 HTTP 或 HTTPS 地址');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Problem('地址仅支持 HTTP(S)，请通过请求头传递认证信息');
  for (const row of input.params)
    if (row.name && row.enabled) url.searchParams.append(interpolate(row.name), interpolate(row.value));
  const headers: Record<string, string> = Object.create(null);
  const headerRows = [...input.headers];
  if (input.auth === 'key') {
    const name = interpolate(input.keyName).trim();
    if (!name) throw new Problem('请填写 API Key 参数名');
    if (input.keyLocation === 'query') url.searchParams.set(name, interpolate(input.keyValue));
    else headerRows.push({ enabled: true, name: input.keyName, value: input.keyValue });
  }
  for (const row of headerRows)
    if (row.name && row.enabled) {
      const key = interpolate(row.name).trim().toLowerCase();
      if (
        [
          'host',
          'content-length',
          'transfer-encoding',
          'connection',
          'upgrade',
          'expect',
          'proxy-authorization',
        ].includes(key)
      )
        throw new Problem('不支持此请求头：' + key);
      headers[key] = interpolate(row.value);
    }
  if (input.auth === 'bearer' && input.token) headers.authorization = 'Bearer ' + interpolate(input.token);
  if (input.auth === 'basic') {
    const user = interpolate(input.username);
    if (user.includes(':')) throw new Problem('Basic 用户名不能包含冒号');
    headers.authorization =
      'Basic ' + Buffer.from(user + ':' + interpolate(input.password)).toString('base64');
  }
  let body: string | Buffer = '';
  if (!['GET', 'HEAD'].includes(input.method) && input.mode !== 'none') {
    if (input.mode === 'form' || input.mode === 'multipart') {
      const entries = input.form
        .filter((r) => r.enabled && r.name)
        .map((r) => [interpolate(r.name), interpolate(r.value)] as [string, string]);
      if (input.mode === 'form') {
        headers['content-type'] = 'application/x-www-form-urlencoded';
        body = new URLSearchParams(entries).toString();
      } else {
        const boundary = '----Bruno' + randomUUID();
        headers['content-type'] = 'multipart/form-data; boundary=' + boundary;
        body =
          entries
            .map(
              ([name, value]) =>
                '--' +
                boundary +
                '\r\nContent-Disposition: form-data; name="' +
                name.replace(/[\r\n"]/g, encodeURIComponent) +
                '"\r\n\r\n' +
                value +
                '\r\n',
            )
            .join('') +
          '--' +
          boundary +
          '--\r\n';
        if (files.length) {
          const closing = '--' + boundary + '--\r\n';
          const parts = [Buffer.from(body.slice(0, -closing.length))];
          let total = 0;
          for (const file of files) {
            const bytes = Buffer.from(file.bytes, 'base64');
            total += bytes.length;
            if (total > 10 * 1024 * 1024) throw new Problem('文件合计不能超过 10 MB');
            const escape = (s: string) => s.replace(/[\r\n"]/g, encodeURIComponent);
            parts.push(
              Buffer.from(
                '--' +
                  boundary +
                  '\r\nContent-Disposition: form-data; name="' +
                  escape(file.name) +
                  '"; filename="' +
                  escape(file.filename) +
                  '"\r\nContent-Type: application/octet-stream\r\n\r\n',
              ),
              bytes,
              Buffer.from('\r\n'),
            );
          }
          body = Buffer.concat([...parts, Buffer.from(closing)]);
        }
      }
    } else body = interpolate(input.body);
  }
  if (typeof body === 'string' && body && input.mode === 'json') {
    try {
      JSON.parse(body);
    } catch {
      throw new Problem('请求体不是有效的 JSON');
    }
    headers['content-type'] ??= 'application/json';
  }
  if (body) headers['content-type'] ??= 'text/plain; charset=utf-8';
  headers['accept-encoding'] = 'identity';
  return { url, body, headers, method: input.method };
}

export class TargetDenied extends Problem {}

export async function execute(config: ReturnType<typeof prepare>, signal: AbortSignal, allowed: string[]) {
  const { url, headers, body, method } = config;
  const start = performance.now();
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const address = isIP(host) ? host : (await lookup(host, { family: 4 })).address;
  if (ipaddr.process(address).range() !== 'unicast' && !allowed.includes(url.origin))
    throw new TargetDenied('内网和本机目标需先加入 ALLOWED_ORIGINS');
  const client = url.protocol === 'https:' ? https : http;
  // Pin the validated address, preserving the original hostname for TLS and Host.
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const req = client.request(
      url,
      {
        agent: false,
        headers,
        method,
        signal,
        family: isIP(address),
        lookup: (_host, _opts, cb) => cb(null, address, isIP(address)),
      },
      resolve,
    );
    req.once('error', reject);
    req.end(body);
  });
  if (res.statusCode === 101) {
    res.destroy();
    throw new Problem('暂不支持协议升级');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > 5 * 1024 * 1024) throw new Problem('响应超过 5 MB');
    chunks.push(chunk);
  }
  return {
    status: res.statusCode!,
    statusText: res.statusMessage,
    headers: res.headers,
    size,
    duration: Math.round(performance.now() - start),
    body: Buffer.concat(chunks).toString(),
  };
}

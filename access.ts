import type { RequestHandler } from 'express';
import { timingSafeEqual } from 'node:crypto';

export function webAuth(password: string) {
  return 'Basic ' + Buffer.from('bruno:' + password, 'utf8').toString('base64');
}
export function webAccess(local: string[], origin?: string, password?: string): RequestHandler {
  if (origin) {
    const url = new URL(origin);
    if (!/^https?:$/.test(url.protocol) || url.origin !== origin)
      throw Error('BRUNO_WEB_ORIGIN 需要完整的 HTTP(S) 来源，不能带路径或末尾斜杠');
    if (!password?.trim()) throw Error('远程 Web 需要 BRUNO_WEB_PASSWORD');
  }
  const expected = password ? Buffer.from(webAuth(password)) : null;
  return (req, res, next) => {
    const host = req.headers.host?.toLowerCase();
    const remote = origin && new URL(origin).host === host;
    const isLocal = req.socket.remoteAddress === '127.0.0.1' && local.includes('http://' + host);
    if (!remote && !isLocal) return res.sendStatus(403);
    const source = req.get('Origin');
    if (source !== undefined && source !== (remote ? origin : 'http://' + host)) return res.sendStatus(403);
    if (req.get('Sec-Fetch-Site') === 'cross-site' && req.path.startsWith('/api/'))
      return res.sendStatus(403);
    res.set('Cache-Control', 'no-store');
    if (expected) {
      const provided = Buffer.from(req.get('Authorization') ?? '');
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected))
        return res.set('WWW-Authenticate', 'Basic realm="Bruno Web", charset="UTF-8"').status(401).end();
    }
    next();
  };
}

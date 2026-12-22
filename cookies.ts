import { CookieJar, Cookie } from 'tough-cookie';
import { z } from 'zod';
import { Problem } from './model.ts';
const jars = new Map<string, CookieJar>();
export function jarFor(session: string) {
  z.uuid().parse(session);
  let jar = jars.get(session);
  if (!jar) {
    if (jars.size >= 100) jars.delete(jars.keys().next().value!);
    jar = new CookieJar();
    jars.set(session, jar);
  }
  return jar;
}
export const cookieInput = z.object({
  session: z.uuid(),
  action: z.enum(['list', 'set', 'remove', 'clear']),
  url: z.string().optional(),
  cookie: z.string().optional(),
  domain: z.string().optional(),
  path: z.string().optional(),
  key: z.string().optional(),
});
export async function cookies(input: z.infer<typeof cookieInput>) {
  const jar = jarFor(input.session);
  if (input.action === 'clear') await jar.removeAllCookies();
  if (input.action === 'set') {
    try {
      const url = new URL(input.url!);
      if (!['http:', 'https:'].includes(url.protocol)) throw Error();
      await jar.setCookie(input.cookie!, url.href);
    } catch {
      throw new Problem('请提供有效 URL 和 Cookie，如 sid=abc; Path=/');
    }
  }
  if (input.action === 'remove') {
    const { domain, path, key } = input;
    if (!domain || !path || !key) throw new Problem('缺少 Cookie 信息');
    await jar.store.removeCookie(domain, path, key);
  }
  const { cookies } = await jar.serialize();
  return cookies
    .filter((c) => (Cookie.fromJSON(c)?.TTL() ?? 0) > 0)
    .map(({ domain, path, key, secure, httpOnly, expires }) => ({
      domain,
      path,
      key,
      secure,
      httpOnly,
      expires,
    }));
}

import { createHash } from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { encrypt, decrypt } from './secrets.ts';
import { CookieJar, Cookie } from 'tough-cookie';
import { z } from 'zod';
import { Problem } from './model.ts';

export function snapshot(jar: CookieJar, now = Date.now()) {
  const state = jar.serializeSync();
  state.cookies = state.cookies.filter((entry) => {
    const cookie = Cookie.fromJSON(entry);
    if (!cookie) return false;
    // Convert Max-Age once, so neither reads nor deserialization can restart the clock.
    if (typeof cookie.maxAge === 'number') {
      if (cookie.maxAge <= 0) return false;
      entry.expires = new Date(Math.min(8640000000000000, now + cookie.maxAge * 1000)).toISOString();
      delete entry.maxAge;
      return true;
    }
    return cookie.TTL(now) > 0;
  });
  return state;
}

export async function purgeExpired(pool: Pool) {
  await pool.query(
    'DELETE FROM bruno_cookie_jars WHERE expires_at <= UTC_TIMESTAMP() ORDER BY expires_at LIMIT 500',
  );
}

export function cookieStore(pool: Pool, workspaceId: number, session: string) {
  const hash = createHash('sha256').update(session.toLowerCase()).digest();
  const key = [workspaceId, hash];
  const context = 'bruno:cookie:v1:' + workspaceId + ':' + hash.toString('hex');
  // Do not insert an empty jar or rewrite ciphertext for each outbound request.
  async function read() {
    const [[row]] = await pool.execute<RowDataPacket[]>(
      'SELECT payload FROM bruno_cookie_jars WHERE workspace_id=? AND session_hash=? AND expires_at>UTC_TIMESTAMP()',
      key,
    );
    if (!row) return new CookieJar();
    const jar = CookieJar.deserializeSync(decrypt(row.payload, context));
    await pool.execute(
      'UPDATE bruno_cookie_jars SET expires_at=UTC_TIMESTAMP()+INTERVAL 24 HOUR WHERE workspace_id=? AND session_hash=? AND expires_at>UTC_TIMESTAMP()',
      key,
    );
    return jar;
  }
  // Serialize only local operations on one jar. Never hold the lock during outbound HTTP.
  async function access<T>(change: (jar: CookieJar) => Promise<T>) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute(
        "INSERT INTO bruno_cookie_jars (workspace_id,session_hash,payload,expires_at) VALUES (?, ?, X'', UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE workspace_id=workspace_id",
        key,
      );
      const [[row]] = await conn.execute<RowDataPacket[]>(
        'SELECT payload,expires_at>UTC_TIMESTAMP() AS active FROM bruno_cookie_jars WHERE workspace_id=? AND session_hash=? FOR UPDATE',
        key,
      );
      const jar = row.active ? CookieJar.deserializeSync(decrypt(row.payload, context)) : new CookieJar();
      const result = await change(jar);
      const state = snapshot(jar);
      if (!state.cookies.length) {
        await conn.execute('DELETE FROM bruno_cookie_jars WHERE workspace_id=? AND session_hash=?', key);
      } else {
        const json = JSON.stringify(state);
        if (state.cookies.length > 500 || Buffer.byteLength(json) > 1024 * 1024)
          throw new Problem('会话 Cookie 超过 500 条或 1 MB，请清理后重试');
        await conn.execute(
          'UPDATE bruno_cookie_jars SET payload=?,expires_at=UTC_TIMESTAMP()+INTERVAL 24 HOUR WHERE workspace_id=? AND session_hash=?',
          [encrypt(json, context), ...key],
        );
      }
      await conn.commit();
      return result;
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }
  return {
    manage: async (input: z.infer<typeof cookieInput>) =>
      input.action === 'list' ? cookies(await read(), input) : access((jar) => cookies(jar, input)),
    header: async (url: string) => (await read()).getCookieString(url),
    receive: (url: string, values: string[]) =>
      access(async (jar) => {
        for (const value of values) await jar.setCookie(value, url, { ignoreError: true });
      }),
  };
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
export async function cookies(jar: CookieJar, input: z.infer<typeof cookieInput>) {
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
  const { cookies } = snapshot(jar);
  return cookies.map(({ domain, path, key, secure, httpOnly, expires }) => ({
    domain,
    path,
    key,
    secure,
    httpOnly,
    expires,
  }));
}

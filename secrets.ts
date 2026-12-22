import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Problem, type Data } from './model.ts';
type Rows = Data['vars'];
let key: Buffer | undefined;
function master(create: boolean) {
  if (key) return key;
  const file = process.env.BRUNO_KEY_FILE || new URL('./.bruno-key', import.meta.url);
  let encoded = process.env.BRUNO_SECRET_KEY;
  if (!encoded) {
    try {
      encoded = readFileSync(file, 'utf8').trim();
    } catch (e) {
      if (!create || (e as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new Problem('找不到加密密钥，请恢复 .bruno-key 或 BRUNO_SECRET_KEY');
      encoded = randomBytes(32).toString('base64');
      writeFileSync(file, encoded, { flag: 'wx', mode: 0o600 });
    }
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length !== 32) throw new Problem('BRUNO_SECRET_KEY 应为 32 字节随机密钥的 Base64');
  key = bytes;
  return key;
}
export function mask(rows: Rows) {
  return rows.map((r) => (r.secret ? { ...r, value: '', stored: true } : r));
}
export function mergeSecrets(rows: Rows, previous: Rows = []): Rows {
  return rows.map((r) => {
    if (!r.secret) return { name: r.name, enabled: r.enabled, value: r.value };
    if (!r.name.trim() || rows.filter((x) => x.name.trim() === r.name.trim()).length !== 1)
      throw new Problem('敏感变量名称不能为空或重复');
    if (!r.stored) return { ...r, stored: false };
    const old = previous.find((x) => x.name === r.name && x.secret);
    if (!old) throw new Problem('请重新填写敏感变量：' + r.name);
    return { ...old, enabled: r.enabled };
  });
}
export function seal(rows: Rows) {
  return rows.map((r) => {
    if (!r.secret) return r;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', master(true), iv);
    cipher.setAAD(Buffer.from(r.name));
    const encrypted = Buffer.concat([
      iv,
      cipher.update(r.value, 'utf8'),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return { ...r, stored: true, value: 'enc:v1:' + encrypted.toString('base64') };
  });
}
export function unlock(rows: Rows): Rows {
  return rows.map((r) => {
    if (!r.secret) return r;
    if (!r.value.startsWith('enc:v1:')) throw new Problem('敏感变量格式异常');
    const raw = Buffer.from(r.value.slice(7), 'base64');
    const cipher = createDecipheriv('aes-256-gcm', master(false), raw.subarray(0, 12));
    cipher.setAAD(Buffer.from(r.name));
    cipher.setAuthTag(raw.subarray(-16));
    return {
      ...r,
      stored: false,
      value: Buffer.concat([cipher.update(raw.subarray(12, -16)), cipher.final()]).toString('utf8'),
    };
  });
}

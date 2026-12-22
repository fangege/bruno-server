import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Problem, type Data } from './model.ts';
type Rows = Data['vars'];
export function master() {
  const encoded = process.env.BRUNO_SECRET_KEY?.trim();
  if (!encoded) throw new Problem('请设置 BRUNO_SECRET_KEY，已有数据请使用原 .bruno-key 的内容');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length !== 32 || bytes.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, ''))
    throw new Problem('BRUNO_SECRET_KEY 应为 32 字节随机密钥的 Base64');
  return bytes;
}
export function encrypt(value: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', master(), iv);
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]);
}
export function decrypt(raw: Buffer, context: string) {
  const cipher = createDecipheriv('aes-256-gcm', master(), raw.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(raw.subarray(-16));
  return Buffer.concat([cipher.update(raw.subarray(12, -16)), cipher.final()]).toString('utf8');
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
    const encrypted = encrypt(r.value, r.name);
    return { ...r, stored: true, value: 'enc:v1:' + encrypted.toString('base64') };
  });
}
export function unlock(rows: Rows): Rows {
  return rows.map((r) => {
    if (!r.secret) return r;
    if (!r.value.startsWith('enc:v1:')) throw new Problem('敏感变量格式异常');
    const raw = Buffer.from(r.value.slice(7), 'base64');
    return { ...r, stored: false, value: decrypt(raw, r.name) };
  });
}

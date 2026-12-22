// Browsers limit randomUUID and the Clipboard API to secure contexts.
export function newSession() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(
    bytes,
    (b, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0'),
  ).join('');
}
export async function copyText(value: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(value);
  const el = document.createElement('textarea');
  el.value = value;
  el.style.position = 'fixed';
  el.style.opacity = '0';
  (document.querySelector('dialog[open]') ?? document.body).appendChild(el);
  try {
    el.select();
    if (!document.execCommand('copy')) throw Error('请手动选择文本复制');
  } finally {
    el.remove();
  }
}

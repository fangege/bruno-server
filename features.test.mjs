import { generate, formats } from './web/generate.ts';
import { empty } from './model.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCollection } from './imports.ts';
import { parseCurl } from './curl.ts';
import { seal, unlock, mask, mergeSecrets } from './secrets.ts';
import { randomBytes } from 'node:crypto';
import { CookieJar } from 'tough-cookie';
import { snapshot, cookies } from './cookies.ts';
test('secret ciphertext, masking and authenticated decryption', () => {
  process.env.BRUNO_SECRET_KEY = randomBytes(32).toString('base64');
  const rows = [{ name: 'x', value: 'plaintext-value', secret: true, enabled: true }];
  const locked = seal(rows);
  assert.ok(!JSON.stringify(locked).includes('plaintext-value'));
  assert.equal(mergeSecrets(mask(rows), unlock(locked))[0].value, 'plaintext-value');
  assert.throws(() => unlock([{ ...locked[0], name: 'other' }]));
});
test('Bruno folder, HTTP request, environment and exported JSON', () => {
  const root = parseCollection([
    { path: 'Demo/environments/dev.bru', text: 'vars {\n  host: test\n}' },
    {
      path: 'Demo/Folder/item.bru',
      text: 'meta {\n  name: Demo\n  type: http\n}\n\nget {\n  url: https://example.org\n}',
    },
  ]);
  assert.equal(root.children[0].data.vars[0].value, 'test');
  assert.equal(root.children[1].children[0].data.url, 'https://example.org');
  const exported = parseCollection([
    {
      path: 'demo.json',
      text: JSON.stringify({
        name: 'Demo',
        items: [
          {
            type: 'http-request',
            name: 'Sample',
            request: { url: 'https://example.org', method: 'POST', body: { mode: 'json', json: '{}' } },
          },
        ],
      }),
    },
  ]);
  assert.equal(exported.children[0].data.body, '{}');
});
test('curl roundtrip and reject shell operations', () => {
  const request = parseCurl("curl -X POST -H 'X-Demo: test' -d '{\"id\":1}' 'https://example.org'");
  assert.equal(parseCurl(generate(request, [], 'Shell', 'curl', false).code).body, request.body);
  assert.throws(() => parseCurl('curl https://example.org | cat'));
  assert.throws(() => parseCurl('curl https://example.org -d @local'));
});
test('cookie isolation, domain matching and removal', async () => {
  const session = crypto.randomUUID();
  const jar = new CookieJar();
  await cookies(jar, { session, action: 'set', url: 'https://example.org', cookie: 'test=abc; Path=/' });
  assert.equal(await jar.getCookieString('https://other.org'), '');
  assert.equal(await new CookieJar().getCookieString('https://example.org'), '');
  await cookies(jar, { session, action: 'remove', domain: 'example.org', path: '/', key: 'test' });
  assert.equal(await jar.getCookieString('https://example.org'), '');
});

test('Cookie Max-Age is anchored on receipt and expired values are discarded', async () => {
  const jar = new CookieJar();
  const now = Date.now();
  await jar.setCookie('a=secret; Max-Age=10', 'https://example.org/');
  await jar.setCookie('b=secret; Max-Age=0', 'https://example.org/');
  const state = snapshot(jar, now);
  assert.equal(state.cookies.length, 1);
  const restored = CookieJar.deserializeSync(state);
  assert.equal(snapshot(restored, now + 9000).cookies.length, 1);
  assert.equal(snapshot(restored, now + 11000).cookies.length, 0);
});

test('code generation includes GET body, recursive variables, shell escaping and masks credentials', () => {
  const row = (name, value) => ({ name, value, enabled: true });
  const d = {
    ...empty,
    url: 'http://{{EdHost}}/test',
    mode: 'json',
    body: '{"q":"{{q}}","v":"{{s}}"}',
    params: [row('a', '{{q}}')],
    headers: [
      row('X-Trace', '{{q}}'),
      row('Cookie', 'private-cookie'),
      { ...row('off', 'disabled'), enabled: false },
    ],
    vars: [row('q', "O'Neil")],
  };
  const layers = [
    [row('EdHost', '{{host}}'), row('host', 'example.org'), { ...row('s', 'private-token'), secret: true }],
  ];
  for (const [language, clients] of Object.entries(formats))
    for (const lang of clients) {
      const { code } = generate(d, layers, language, lang, true);
      assert.ok(code.includes('example.org') && code.includes('/test'), language + ' ' + lang);
      assert.doesNotMatch(code, /private-|disabled/);
    }
  const parsed = parseCurl(generate(d, layers, 'Shell', 'curl', true).code);
  assert.equal(JSON.parse(parsed.body).q, "O'Neil");
  assert.equal(parsed.headers[0].value, "O'Neil");
  assert.match(generate(d, layers, 'Shell', 'curl', false).code, /{{EdHost}}/);
  assert.throws(
    () => generate({ ...d, vars: [row('EdHost', '{{EdHost}}')] }, layers, 'Shell', 'curl', true),
    /循环/,
  );
});

test('interpolation and plaintext credential display are independent', () => {
  const row = (name, value) => ({ name, value, enabled: true });
  const request = {
    ...empty,
    url: 'https://example.org/test',
    headers: [
      row('Cookie', 'sid={{sid}}; lang=en; key={{private}}'),
      row('Authorization', 'Bearer {{sid}}'),
    ],
    vars: [row('sid', 'demo-id'), { ...row('private', 'never-export'), secret: true }],
  };
  const preview = (expand, reveal) => generate(request, [], 'Shell', 'curl', expand, false, reveal);
  assert.equal(preview(true, false).hasTemplates, true);
  assert.doesNotMatch(preview(true, false).code, /demo-id|lang=en|never-export/);
  assert.match(preview(false, false).code, /sid={{sid}}; lang=<redacted>; key={{private}}/);
  assert.match(preview(false, false).code, /Bearer {{sid}}/);
  assert.match(preview(false, true).code, /sid={{sid}}; lang=en; key={{private}}/);
  assert.match(preview(true, true).code, /sid=demo-id; lang=en; key=<redacted>/);
  assert.doesNotMatch(preview(true, true).code, /never-export/);
  const literal = { ...request, headers: [row('Cookie', 'sid=demo')] };
  const result = generate(literal, [], 'Shell', 'curl', true);
  assert.equal(result.hasTemplates, false);
  assert.equal(result.hasCredentials, true);
  assert.doesNotMatch(result.code, /sid=demo/);
  assert.match(generate(literal, [], 'Shell', 'curl', true, false, true).code, /sid=demo/);
});

test('all original snippet targets retain templates, headers and body formats', () => {
  assert.equal(Object.keys(formats).length, 20);
  assert.equal(Object.values(formats).flat().length, 39);
  const row = (name, value) => ({ name, value, enabled: true });
  for (const mode of ['none', 'json', 'form', 'multipart', 'text']) {
    for (const [language, clients] of Object.entries(formats))
      for (const client of clients) {
        const data = {
          ...empty,
          url: '{{baseUrl}}/test?a=b',
          headers: [row('X-Trace', 'trace123')],
          method: 'POST',
          mode,
          form: [row('field', 'testvalue')],
          body: '{"a":"testvalue"}',
        };
        const { code } = generate(data, [], language, client, false);
        for (const part of ['{{baseUrl}}', '/test', 'trace123', ...(mode === 'none' ? [] : ['testvalue'])])
          assert.ok(code.includes(part), language + ' ' + client + ' ' + mode + ' ' + part);
      }
  }
});

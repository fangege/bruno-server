import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCollection } from './imports.ts';
import { exportCurl, parseCurl } from './curl.ts';
import { seal, unlock, mask, mergeSecrets } from './secrets.ts';
import { randomBytes } from 'node:crypto';
import { jarFor, cookies } from './cookies.ts';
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
  assert.equal(parseCurl(exportCurl(request)).body, request.body);
  assert.throws(() => parseCurl('curl https://example.org | cat'));
  assert.throws(() => parseCurl('curl https://example.org -d @local'));
});
test('cookie isolation, domain matching and removal', async () => {
  const session = crypto.randomUUID();
  await cookies({ session, action: 'set', url: 'https://example.org', cookie: 'test=abc; Path=/' });
  assert.equal(await jarFor(session).getCookieString('https://other.org'), '');
  assert.equal(await jarFor(crypto.randomUUID()).getCookieString('https://example.org'), '');
  await cookies({ session, action: 'remove', domain: 'example.org', path: '/', key: 'test' });
  assert.equal(await jarFor(session).getCookieString('https://example.org'), '');
});

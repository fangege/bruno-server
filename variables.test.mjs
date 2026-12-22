import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepare } from './execute.ts';
import { empty, data } from './model.ts';
import { resolver } from './variables.ts';
const row = (name, value) => ({ name, value, enabled: true });
const request = { ...empty, url: 'https://example.org/', method: 'POST' };
test('recursive variables, precedence, disabled rows and errors', () => {
  const { interpolate } = resolver([
    [row('host', 'one'), row('path', '{{host}}/v1')],
    [row('host', 'two'), { ...row('host', 'three'), enabled: false }],
  ]);
  assert.equal(interpolate('{{ path }}'), 'two/v1');
  assert.throws(() => interpolate('{{missing}}'), /未定义/);
  assert.throws(() => resolver([[row('x', '{{y}}'), row('y', '{{x}}')]]).interpolate('{{x}}'), /循环/);
});
test('multipart text and api key', () => {
  const config = prepare(
    { ...request, mode: 'multipart', form: [row('name', '{{v}}')], auth: 'key', keyValue: '{{v}}' },
    [[row('v', 'abc')]],
  );
  assert.equal(config.headers['x-api-key'], 'abc');
  assert.match(config.headers['content-type'], /multipart\/form-data/);
  assert.match(config.body, /name="name"\r\n\r\nabc/);
  assert.equal(
    prepare({ ...request, auth: 'key', keyLocation: 'query', keyValue: 'a b' }, []).url.searchParams.get(
      'X-API-Key',
    ),
    'a b',
  );
  assert.throws(() => prepare({ ...request, auth: 'key', keyName: 'Host' }, []), /不支持/);
});
test('legacy saved data retains bearer auth', () => {
  const legacy = data.parse({
    method: 'GET',
    url: request.url,
    token: 'demo',
    body: '',
    vars: [],
    params: [],
    headers: [],
    mode: 'none',
  });
  assert.equal(prepare(legacy, []).headers.authorization, 'Bearer demo');
  assert.equal(prepare({ ...legacy, auth: 'none' }, []).headers.authorization, undefined);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, stringify } from 'yaml';
import { data, empty } from './model.ts';
import { decodeSnapshot, toOpenCollection, validatePaths } from './opencollection.ts';

function demo() {
  const s = JSON.parse(readFileSync(new URL('./docs/examples/workspace.json', import.meta.url)));
  const items = s.items.map((n, i) => ({
    ...n,
    id: i + 1,
    parent_id: n.parentRef ? s.items.findIndex((t) => t.ref === n.parentRef) + 1 : null,
    data: data.parse({ ...empty, ...n.data }),
  }));
  return toOpenCollection(1, s.globals.vars, items);
}
function edit(bundle, name, fn) {
  const file = bundle.files.find((f) => f.path.endsWith(name));
  const doc = parse(file.content);
  fn(doc);
  file.content = stringify(doc);
}
test('native files preserve scopes, execution order, JS and edited examples', () => {
  const bundle = demo();
  assert.equal(bundle.files.length, 9);
  edit(bundle, '01 查询商品.yml', (doc) => {
    assert.equal(doc.http.url, '{{baseUrl}}/products?sku={{sku}}');
    assert.match(doc.runtime.scripts.at(-1).code, /require\('\.\/checks.js'\)/);
  });
  edit(bundle, '两件商品.yml', (doc) => {
    doc.http.body.data = '{"quantity":3}';
    doc.http.headers.push({ name: 'a', value: 'b', disabled: true });
    doc.runtime.scripts.at(-1).code = doc.runtime.scripts.at(-1).code.replaceAll('24', '36');
  });
  bundle.files.reverse();
  const copy = decodeSnapshot(bundle);
  assert.equal(copy.globals.vars[0].value, 'bruno-demo');
  const find = (k) => copy.items.find((n) => n.kind === k);
  assert.equal(find('folder').parentRef, find('collection').ref);
  assert.equal(find('environment').data.vars[0].name, 'baseUrl');
  assert.ok(find('js').data.body.startsWith('exports.check'));
  const [get, post] = copy.items.filter((n) => n.kind === 'request');
  assert.equal(get.data.params[0].value, '{{sku}}');
  assert.equal(get.data.url, '{{baseUrl}}/products');
  assert.equal(post.parentRef, find('folder').ref);
  assert.equal(post.data.examples.length, 2);
  const first = post.data.examples[0];
  assert.equal(first.name, '两件商品');
  assert.equal(first.body, '{"quantity":3}');
  assert.equal(first.headers.at(-1).enabled, false);
  assert.match(first.tests, /36/);
  assert.doesNotMatch(post.data.tests, /36/);
  assert.match(post.data.body, /quantity":2/);
});
test('native importer refuses ambiguous, invalid or unsupported files', () => {
  for (const path of ['../x.js', '/x.yml', 'd:\\x.js', 'foo/.git/x.js', 'a/CON.yml', 'a/index.json'])
    assert.throws(() => validatePaths([{ path }]));
  assert.throws(() => validatePaths([{ path: 'A.js' }, { path: 'a.js' }]));
  const a = demo();
  edit(a, '两件商品.yml', (doc) => {
    doc.http.method = 'PUT';
  });
  assert.throws(() => decodeSnapshot(a), /公共字段/);
  const b = demo();
  edit(b, '01 查询商品.yml', (doc) => {
    doc.http.body = { type: 'binary', data: 'bad' };
  });
  assert.throws(() => decodeSnapshot(b), /格式错误/);
  const c = demo();
  c.files = c.files.filter((f) => !f.path.endsWith('/folder.yml'));
  assert.throws(() => decodeSnapshot(c), /父目录/);
  const missing = demo();
  missing.files = missing.files.filter(
    (f) => f.path === 'workspace.yml' || f.path === 'environments/Global.yml',
  );
  assert.throws(() => decodeSnapshot(missing), /opencollection.yml/);
  const d = demo();
  d.files.find((f) => f.path.endsWith('Global.yml')).content = 'name: &a test\nvariables: *a';
  assert.throws(() => decodeSnapshot(d));
});
test('inactive branches stay outside runnable files, secrets are blank, names cannot escape', () => {
  const vars = [{ name: 'private', value: '<bruno:redacted>', secret: true, enabled: true }];
  const rows = [
    { id: 1, parent_id: null, name: '../test', kind: 'collection', data: empty },
    { id: 2, parent_id: 1, name: 'Skip', kind: 'folder', data: { ...empty, ignored: true } },
    { id: 3, parent_id: 2, name: 'Hidden', kind: 'request', data: empty },
    ...['form', 'multipart', 'text', 'none'].map((mode, i) => ({
      id: 4 + i,
      parent_id: 1,
      name: 'con',
      kind: 'request',
      data: {
        ...empty,
        mode,
        auth: 'key',
        keyValue: '{{apiKey}}',
        form: [{ name: 'a', value: 'b', enabled: true }],
      },
    })),
  ];
  const bundle = toOpenCollection(8, vars, rows);
  assert.ok(!bundle.files.some((f) => f.path.includes('Hidden')));
  const { items, globals } = decodeSnapshot(bundle);
  assert.equal(globals.vars[0].value, '');
  assert.equal(globals.vars[0].enabled, false);
  assert.equal(items.length, 7);
  assert.equal(items.find((n) => n.name === 'Skip').data.ignored, true);
  assert.deepEqual(
    items.filter((n) => n.name === 'con').map((n) => n.data.mode),
    ['form', 'multipart', 'text', 'none'],
  );
  assert.equal(items.find((n) => n.data.mode === 'multipart').data.form[0].value, 'b');
  assert.equal(items.find((n) => n.data.mode === 'text').data.keyValue, '{{apiKey}}');
});

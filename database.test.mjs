import { test } from 'node:test';
import assert from 'node:assert/strict';
import { databaseConfig } from './database.ts';

test('DSN preserves special characters and defaults to bruno', () => {
  assert.deepEqual(databaseConfig('dsn://user:p@@ss:wo/rd#%@tcp(db.internal:3306)'), {
    user: 'user',
    password: 'p@@ss:wo/rd#%',
    host: 'db.internal',
    port: 3306,
    database: 'bruno',
  });
});
test('DSN accepts custom database, IPv6 and optional port', () => {
  assert.equal(databaseConfig('dsn://a:b@tcp(localhost)/test').port, 3306);
  assert.deepEqual(databaseConfig('dsn://u:p@tcp([::1]:3307)/dev'), {
    user: 'u',
    password: 'p',
    host: '::1',
    port: 3307,
    database: 'dev',
  });
});
test('missing and malformed DSNs fail without printing credentials', () => {
  for (const s of [
    '',
    'invalid',
    'dsn://u:secret@tcp(db:0)',
    'dsn://u:secret@tcp(db:65536)',
    'dsn://u:secret@tcp()/db',
  ]) {
    assert.throws(
      () => databaseConfig(s),
      (e) => e.message.includes('DB_DSN') && !e.message.includes('secret'),
    );
  }
});

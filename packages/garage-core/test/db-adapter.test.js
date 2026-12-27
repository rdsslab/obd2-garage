import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  createSqliteAdapter, openSqliteDatabase,
  createPostgresAdapter, migrate, schemaVersion, SCHEMA_VERSION,
} from '../src/index.js';

test('sqlite adapter: prepare all/get/run y transacción con rollback', async () => {
  const db = createSqliteAdapter(DatabaseSync);
  await db.exec('CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER)');
  await db.prepare('INSERT INTO t (id, n) VALUES (?, ?)').run('a', 1);

  assert.deepEqual((await db.prepare('SELECT n FROM t WHERE id = ?').get('a')).n, 1);
  assert.equal((await db.prepare('SELECT * FROM t').all()).length, 1);

  await assert.rejects(db.transaction(async (tx) => {
    await tx.prepare('INSERT INTO t (id, n) VALUES (?, ?)').run('b', 2);
    throw new Error('boom');
  }), /boom/);
  assert.equal((await db.prepare('SELECT * FROM t').all()).length, 1);

  await db.transaction(async (tx) => {
    await tx.prepare('INSERT INTO t (id, n) VALUES (?, ?)').run('c', 3);
  });
  assert.equal((await db.prepare('SELECT * FROM t').all()).length, 2);
  db.close();
});

test('sqlite adapter: migrate es idempotente y siembra catálogos', async () => {
  const db = await openSqliteDatabase(DatabaseSync);
  assert.equal(await schemaVersion(db), SCHEMA_VERSION);

  const fuel = await db.prepare('SELECT COUNT(*) AS n FROM fuel_type').get();
  assert.ok(Number(fuel.n) > 0, 'fuel_type sembrado');
  const plans = await db.prepare('SELECT COUNT(*) AS n FROM plan').get();
  assert.equal(Number(plans.n), 5);

  const applied = await migrate(db);
  assert.equal(applied, SCHEMA_VERSION);
  assert.equal(Number((await db.prepare('SELECT COUNT(*) AS n FROM plan').get()).n), 5);
  db.close();
});

test('postgres adapter: exige constructor y url', () => {
  assert.throws(() => createPostgresAdapter(undefined, { url: 'postgres://x' }), /Sequelize/);
  assert.throws(() => createPostgresAdapter(class {}, {}), /url/);
});

test('postgres adapter: usa replacements y transacción scoped', async () => {
  const queries = [];
  class FakeSequelize {
    constructor(url, options) {
      this.url = url;
      this.options = options;
    }
    async query(sql, options) {
      queries.push({ sql, options });
      return [[{ answer: 42 }], { rowCount: 1 }];
    }
    async transaction(fn) {
      return fn({ id: 'tx' });
    }
    async close() {
      queries.push({ closed: true });
    }
  }

  const db = createPostgresAdapter({ Sequelize: FakeSequelize }, { url: 'postgres://garage' });
  assert.equal(db.dialect, 'postgres');
  assert.deepEqual(await db.prepare('SELECT ? AS answer').all(7), [{ answer: 42 }]);
  assert.deepEqual(queries[0].options.replacements, [7]);

  await db.transaction(async (tx) => {
    await tx.prepare('SELECT ? AS answer').get(9);
  });
  assert.equal(queries[1].options.transaction.id, 'tx');
  assert.deepEqual(queries[1].options.replacements, [9]);

  await db.close();
  assert.equal(queries.at(-1).closed, true);
});

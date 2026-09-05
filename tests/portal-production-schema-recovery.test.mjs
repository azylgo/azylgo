import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { buildBootstrapBatch } from '../scripts/bootstrap-owner-staff-admin.mjs';
import { assertSchemaOnlySql, portalSchemaPreparation } from '../scripts/repair-portal-runtime-schema.mjs';

const portalSource = await readFile(new URL('../db/portal.ts', import.meta.url), 'utf8');

function d1(database) {
  const prepare = (sql, params = []) => ({
    sql, params,
    bind(...values) { return prepare(sql, values); },
    async first() { return database.prepare(sql).get(...params) ?? null; },
    async all() { return { results: database.prepare(sql).all(...params), success: true }; },
    async run() { return { meta: database.prepare(sql).run(...params), success: true }; },
  });
  return { prepare, async batch(statements) {
    database.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      database.exec('COMMIT');
      return results;
    } catch (error) { database.exec('ROLLBACK'); throw error; }
  } };
}

async function ownerBootstrappedDatabase() {
  const database = new DatabaseSync(':memory:');
  database.exec('PRAGMA foreign_keys = ON');
  const folder = new URL('../drizzle/', import.meta.url);
  const names = (await readdir(folder)).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
  for (const name of names) database.exec(await readFile(new URL(name, folder), 'utf8'));
  for (const statement of buildBootstrapBatch({ staffEmail: 'owner@example.invalid', accessSubject: 'synthetic-access-subject' })) {
    database.prepare(statement.sql).all(...statement.params);
  }
  return database;
}

test('a migrated database plus owner role is not sufficient for portal accounts', async () => {
  const database = await ownerBootstrappedDatabase();
  try {
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN ('accounts','account_roles','representative_profiles','intake_account_deletion_locks')").get().count, 4);
    assert.throws(() => database.prepare('SELECT auth_user_id FROM accounts').all(), /no such column: auth_user_id/);
    const prepareSchema = portalSchemaPreparation(portalSource);
    const runtimeDatabase = d1(database);
    const guardedDatabase = { ...runtimeDatabase, prepare(sql) { assertSchemaOnlySql(sql); return runtimeDatabase.prepare(sql); } };
    await prepareSchema(guardedDatabase);
    assert.ok(database.prepare('PRAGMA table_info(accounts)').all().some(column => column.name === 'auth_user_id'));
    assert.ok(database.prepare('PRAGMA index_list(accounts)').all().some(index => index.name === 'accounts_auth_user_unique'));
    database.prepare('INSERT INTO accounts (id, auth_user_id, email, display_name) VALUES (?, ?, ?, ?)').run('synthetic-new-account', 'synthetic-auth-user', 'new@example.invalid', 'Synthetic account');
    assert.equal(database.prepare('SELECT id FROM accounts WHERE auth_user_id = ?').get('synthetic-auth-user').id, 'synthetic-new-account');
    database.prepare("INSERT INTO user_preferences (account_id,locale) VALUES (?,'ru')").run('synthetic-new-account');
    assert.equal(database.prepare('SELECT locale FROM user_preferences WHERE account_id = ?').get('synthetic-new-account').locale, 'ru');
    await prepareSchema(guardedDatabase);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM accounts').get().count, 2);
    assert.equal(database.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { database.close(); }
});

test('schema recovery refuses account reads, deletion and data updates', () => {
  for (const sql of ['SELECT * FROM accounts', 'DELETE FROM accounts', 'DROP TABLE accounts',
    'UPDATE accounts SET auth_user_id = NULL', 'INSERT INTO accounts VALUES (1)']) {
    assert.throws(() => assertSchemaOnlySql(sql), /NON_SCHEMA_SQL_REJECTED/);
  }
});

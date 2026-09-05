// Additive repair of the existing EU database; never publishes or deletes data.
import { readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { boundedJson } from './bootstrap-owner-staff-admin.mjs';

export const PORTAL_REPAIR_DATABASE = '87d81b73-383e-485d-90f1-d33df863455a';
const ACCOUNT = '1838cabc3da8f0c0a3cc1df697d60ec3';
const BUILD = 'dcfc8093fc24056e37697918d78d61196f1ee8a8';
const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${PORTAL_REPAIR_DATABASE}`;
const fail = code => { throw new Error(code); };

export function portalSchemaPreparation(source) {
  const schemaStart = source.indexOf('const SCHEMA_STATEMENTS = [');
  const schemaEnd = source.indexOf('\nfunction runtimeEnv()', schemaStart);
  const functionStart = source.indexOf('async function preparePortalSchema(');
  const functionEnd = source.indexOf('\nfunction normalizedEmail(', functionStart);
  if (schemaStart < 0 || schemaEnd < 0 || functionStart < 0 || functionEnd < 0) fail('PORTAL_SCHEMA_SOURCE_INVALID');
  const context = vm.createContext({});
  vm.runInContext(stripTypeScriptTypes(source.slice(schemaStart, schemaEnd) + source.slice(functionStart, functionEnd)), context);
  return context.preparePortalSchema;
}

export function assertSchemaOnlySql(sql) {
  const value = sql.trim();
  if (/^CREATE (?:UNIQUE )?(?:TABLE|INDEX) IF NOT EXISTS\s/i.test(value)) return;
  if (/^ALTER TABLE (?:accounts|person_profiles|case_tasks|portal_cases|case_reminders) ADD COLUMN\s/i.test(value)) return;
  if (/^PRAGMA table_info\((?:accounts|person_profiles|case_tasks|portal_cases|case_reminders)\)$/.test(value)) return;
  if (/^SELECT COUNT\(\*\) AS count FROM sqlite_master\s+WHERE type = 'table' AND name IN \(/.test(value)) return;
  if (value === 'SELECT auth_user_id FROM accounts LIMIT 0') return;
  fail('PORTAL_REPAIR_NON_SCHEMA_SQL_REJECTED');
}

export async function repairPortalRuntimeSchema({ token, confirmedDatabaseId, output, fetchImpl = fetch }) {
  if (confirmedDatabaseId !== PORTAL_REPAIR_DATABASE) fail('PORTAL_REPAIR_EXACT_DATABASE_REQUIRED');
  if (typeof token !== 'string' || token.length < 20) fail('PORTAL_REPAIR_TOKEN_REQUIRED');
  let mutationStatements = 0;
  async function api(path, body) {
    const response = await fetchImpl(API + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
    const payload = await boundedJson(response);
    if (!response.ok || payload.success !== true) {
      const messages = (payload.errors ?? []).map(error => String(error.message ?? '')).join(' ');
      const classes = [['MISSING_COLUMN', /no such column/i], ['MISSING_TABLE', /no such table/i],
        ['DUPLICATE_COLUMN', /duplicate column/i], ['FOREIGN_KEY', /foreign key/i], ['UNIQUE', /unique constraint/i],
        ['SQL_AUTH', /not authorized|SQLITE_AUTH/i], ['SQL_SYNTAX', /syntax error/i]]
        .filter(([, pattern]) => pattern.test(messages)).map(([code]) => code);
      fail(`PORTAL_REPAIR_API_HTTP_${response.status}_${classes.join('_') || 'REQUEST_FAILED'}`);
    }
    return payload.result;
  }
  async function queries(statements) {
    for (const statement of statements) assertSchemaOnlySql(statement.sql);
    const result = await api('/query', { batch: statements.map(({ sql }) => ({ sql, params: [] })) });
    if (!Array.isArray(result) || result.length !== statements.length
      || result.some(item => item.success !== true || !Array.isArray(item.results))) fail('PORTAL_REPAIR_QUERY_RESULT_INVALID');
    mutationStatements += statements.filter(({ sql }) => /^(CREATE|ALTER)\s/i.test(sql.trim())).length;
    return result;
  }
  const prepare = sql => ({
    sql,
    async first() { return (await queries([{ sql }]))[0].results[0] ?? null; },
    async all() { return (await queries([{ sql }]))[0]; },
    async run() { return (await queries([{ sql }]))[0]; },
  });
  const database = { prepare, async batch(statements) {
    const results = [];
    for (let offset = 0; offset < statements.length; offset += 20) {
      results.push(...await queries(statements.slice(offset, offset + 20)));
    }
    return results;
  } };

  const healthResponse = await fetchImpl('https://azylgo.pl/healthz', { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  const health = await boundedJson(healthResponse, 4096);
  if (healthResponse.status !== 200 || health.buildSha !== BUILD) fail('PORTAL_REPAIR_PRODUCTION_CHANGED');
  const details = await api('');
  if (details.uuid !== PORTAL_REPAIR_DATABASE || details.name !== 'azylgo-portal-eu'
    || details.jurisdiction !== 'eu' || details.read_replication?.mode !== 'disabled') fail('PORTAL_REPAIR_DATABASE_BOUNDARY_INVALID');
  const before = await prepare('PRAGMA table_info(accounts)').all();
  const alreadyLinked = before.results.some(column => column.name === 'auth_user_id');
  console.log(JSON.stringify({ kind: 'portal-schema-before', databaseId: PORTAL_REPAIR_DATABASE,
    authUserLinkPresent: alreadyLinked, jurisdiction: 'eu', userRowsRead: false }));
  const checkpoint = await api('/time_travel/bookmark');
  if (typeof checkpoint.bookmark !== 'string' || !checkpoint.bookmark || checkpoint.bookmark.length > 256) fail('PORTAL_REPAIR_BOOKMARK_MISSING');
  if (output) await writeFile(resolve(output), JSON.stringify({ status: 'prepared', databaseId: PORTAL_REPAIR_DATABASE,
    productionBuild: BUILD, bookmark: checkpoint.bookmark, userRowsRead: false }) + '\n', { mode: 0o600, flag: 'wx' });
  const source = await readFile(new URL('../db/portal.ts', import.meta.url), 'utf8');
  await portalSchemaPreparation(source)(database);
  const after = await prepare('PRAGMA table_info(accounts)').all();
  if (!after.results.some(column => column.name === 'auth_user_id')) fail('PORTAL_REPAIR_LINK_STILL_MISSING');
  const receipt = { kind: 'portal-schema-repair', status: 'repaired', databaseId: PORTAL_REPAIR_DATABASE,
    productionBuild: BUILD, bookmark: checkpoint.bookmark, authUserLinkWasMissing: !alreadyLinked,
    authUserLinkPresent: true, mutationStatements, dataRowsModified: false, userRowsRead: false,
    workerPublicationPerformed: false, originalDatabaseTouched: false };
  if (output) await writeFile(resolve(output), JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    console.log(JSON.stringify(await repairPortalRuntimeSchema({ token: process.env.CLOUDFLARE_API_TOKEN,
      confirmedDatabaseId: process.env.CONFIRM_DATABASE_ID, output: process.env.REPAIR_RECEIPT_PATH })));
  } catch (error) {
    const code = String(error?.message ?? '');
    console.error(/^PORTAL_REPAIR_[A-Z0-9_]+$/.test(code) ? code : 'PORTAL_REPAIR_FAILED');
    process.exitCode = 1;
  }
}

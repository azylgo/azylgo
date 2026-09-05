#!/usr/bin/env node
// Owner-authorized EU preparation. Never alters/deletes the source or changes Worker bindings.
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { resolveCloudflareAuth } from "./manage-cloudflare-full-control-plane.mjs";

const account = "1838cabc3da8f0c0a3cc1df697d60ec3";
const sourceId = "8461e55b-993f-4800-b973-d34a3bf7979e";
const sourceName = "azylgo-portal";
const targetName = "azylgo-portal-eu";
const base = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database`;
const limit = 64 * 1024 * 1024;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
let targetId = null;
let stage = "configuration";
let apiOperation = "NONE";
let auth;
const requireValue = (value, code) => { if (!value) throw new Error(code); };
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function importErrorClass(result) {
  const message = [result?.error, ...(result?.messages ?? [])].filter((item) => typeof item === "string").join(" ");
  const classes = [
    ["FOREIGN_KEY", /foreign key/i], ["NOT_NULL", /not null/i],
    ["UNIQUE", /unique constraint/i], ["CHECK", /check constraint/i],
    ["ALREADY_EXISTS", /already exists/i], ["MISSING_TABLE", /no such table/i],
    ["MISSING_COLUMN", /no such column/i], ["TRANSACTION", /transaction/i],
    ["SQL_AUTH", /not authorized/i], ["SQL_SYNTAX", /syntax error/i],
    ["SQL_LIMIT", /too many|too long|limit/i], ["HASH_MISMATCH", /etag|checksum|hash/i],
  ].filter(([, pattern]) => pattern.test(message)).map(([code]) => code);
  const identifiers = [...message.matchAll(/(?:no such table|no such column|UNIQUE constraint failed|NOT NULL constraint failed|CHECK constraint failed):\s*([A-Za-z_][A-Za-z0-9_.]{0,79})/gi)]
    .map((match) => match[1]);
  return { classes, identifiers };
}

async function api(path, body, method = body === undefined ? "GET" : "POST") {
  apiOperation = path.includes("/query") ? "QUERY" : path.includes("/time_travel/") ? "BOOKMARK"
    : path.includes("/export") ? "EXPORT" : path.includes("/import") ? "IMPORT"
      : method === "POST" ? "CREATE" : method === "PUT" ? "UPDATE" : "DETAIL_OR_LIST";
  const response = await fetch(`${base}${path}`, {
    method, headers: { ...auth.headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: "error", signal: AbortSignal.timeout(30_000),
  });
  const payload = await response.json();
  if (!response.ok || payload.success !== true) {
    const codes = (payload.errors ?? []).map((error) => error.code).filter(Number.isInteger);
    const messages = (payload.errors ?? []).map((error) => String(error.message || "")).join(" ");
    if (stage === "verify-clean-quick-check") {
      // This query reads no account/content rows; retain the provider's schema diagnostic.
      console.log(JSON.stringify({ stage, providerDiagnostic: messages.replace(/https?:\/\/\S+/g, "[url]").replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]").slice(0, 800) }));
    }
    const known = [
      ["SQL_AUTH", /not authorized|SQLITE_AUTH/i], ["MISSING_TABLE", /no such table/i],
      ["SQL_SYNTAX", /syntax error/i], ["SQL_LIMIT", /too many|too long|limit/i],
      ["TIME_TRAVEL", /time travel|bookmark/i], ["INVALID_REQUEST", /invalid|required/i],
    ].filter(([, pattern]) => pattern.test(messages)).map(([code]) => code).join("_");
    throw new Error(`D1_HTTP_${response.status}_CODES_${codes.join("_") || "NONE"}_${known || "UNCLASSIFIED"}`);
  }
  return payload.result;
}

async function query(id, sql) {
  const result = await api(`/${id}/query`, { sql, params: [] });
  requireValue(Array.isArray(result) && result.length === 1 && result[0].success === true
    && Array.isArray(result[0].results), "D1_QUERY_RESULT_INVALID");
  return result[0].results;
}

async function snapshot(id) {
  stage = id === sourceId ? "inspect-source-schema" : "inspect-copy-schema";
  const schema = await query(id, "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE substr(name, 1, 7) != 'sqlite_' AND substr(name, 1, 4) != '_cf_' ORDER BY type, name");
  const tables = schema.filter((item) => item.type === "table").map((item) => item.name);
  requireValue(tables.every((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)), "D1_TABLE_NAME_UNSUPPORTED");
  requireValue(!schema.some((item) => /CREATE\s+VIRTUAL\s+TABLE/i.test(item.sql || "")), "D1_VIRTUAL_TABLE_COPY_REQUIRES_SEPARATE_MIGRATION");
  stage = id === sourceId ? "inspect-source-counts" : "inspect-copy-counts";
  const counts = [];
  for (let offset = 0; offset < tables.length; offset += 5) {
    counts.push(...await Promise.all(tables.slice(offset, offset + 5).map(async (name) => {
      const rows = await query(id, `SELECT COUNT(*) AS row_count FROM "${name}"`);
      requireValue(rows.length === 1 && Number.isSafeInteger(rows[0].row_count), "D1_ROW_COUNT_INVALID");
      return { table_name: name, row_count: rows[0].row_count };
    })));
  }
  return { schema, counts };
}

function storageUrl(raw) {
  const url = new URL(raw);
  requireValue(url.protocol === "https:" && url.hostname.endsWith(".r2.cloudflarestorage.com")
    && !url.username && !url.password && (!url.port || url.port === "443"), "D1_STORAGE_URL_INVALID");
  return url;
}

async function poll(path, firstBody, operation) {
  const deadline = Date.now() + 120_000;
  let body = firstBody;
  while (Date.now() < deadline) {
    const result = await api(path, body);
    if (result?.status === "error" || result?.error) {
      console.log(JSON.stringify({ stage: "provider-import-or-export-error", operation, ...importErrorClass(result) }));
      throw new Error(`D1_${operation}_FAILED`);
    }
    if (result.status === "complete") return result;
    requireValue(typeof result.at_bookmark === "string" && result.at_bookmark.length > 0,
      `D1_${operation}_BOOKMARK_MISSING`);
    body = operation === "EXPORT"
      ? { output_format: "polling", current_bookmark: result.at_bookmark }
      : { action: "poll", current_bookmark: result.at_bookmark };
    await wait(2_000);
  }
  throw new Error(`D1_${operation}_DEFERRED_AFTER_TWO_MINUTES`);
}

async function main() {
  auth = resolveCloudflareAuth({
    apiEmail: process.env.CLOUDFLARE_EMAIL_SENDING_API_EMAIL,
    globalApiKey: process.env.CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY,
  });
  requireValue(process.env.CONFIRM_SOURCE_ID === sourceId, "EXACT_SOURCE_CONFIRMATION_REQUIRED");
  if (["initialize-clean", "verify-clean"].includes(process.env.D1_COPY_OPERATION)) {
    stage = "initialize-clean-eu";
    targetId = process.env.EXISTING_TARGET_ID;
    requireValue(targetId === "87d81b73-383e-485d-90f1-d33df863455a", "EXACT_EXISTING_TARGET_REQUIRED");
    const target = await api(`/${targetId}`);
    requireValue(target.name === targetName && target.jurisdiction === "eu"
      && target.read_replication?.mode === "disabled", "TARGET_EU_BOUNDARY_UNCONFIRMED");
    const existing = await query(targetId, "SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 7) != 'sqlite_' AND substr(name, 1, 4) != '_cf_'");
    const directory = new URL("../drizzle/", import.meta.url);
    const files = (await readdir(directory)).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
    requireValue(files.length === 40 && files.every((name, index) => Number(name.slice(0, 4)) === index), "EXACT_0000_TO_0039_MIGRATIONS_REQUIRED");
    if (process.env.D1_COPY_OPERATION === "initialize-clean") {
    requireValue(existing.length === 0, "CLEAN_INITIALIZATION_REFUSES_NONEMPTY_DATABASE");
    await query(targetId, "CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)");
    for (const name of files) {
      stage = `initialize-${name.slice(0, 4)}`;
      const sql = await readFile(new URL(name, directory), "utf8");
      const result = await api(`/${targetId}/query`, { sql, params: [] });
      requireValue(Array.isArray(result) && result.length > 0 && result.every((item) => item.success === true), "SCHEMA_MIGRATION_FAILED");
      await query(targetId, `INSERT INTO d1_migrations (name) VALUES ('${name}')`);
      console.log(JSON.stringify({ applied: name }));
    }
    }
    stage = "verify-clean-migrations";
    const applied = await query(targetId, "SELECT name FROM d1_migrations ORDER BY name");
    requireValue(JSON.stringify(applied.map((row) => row.name)) === JSON.stringify(files), "EU_MIGRATION_HISTORY_MISMATCH");
    requireValue((await query(targetId, "SELECT COUNT(*) AS count FROM accounts"))[0]?.count === 0, "EU_DATABASE_NOT_EMPTY_OF_ACCOUNTS");
    stage = "verify-clean-quick-check";
    let quickCheck = "ok";
    try {
      const integrity = await query(targetId, "PRAGMA quick_check");
      requireValue(integrity.length === 1 && Object.values(integrity[0])[0] === "ok", "EU_SCHEMA_INTEGRITY_FAILED");
    } catch (error) {
      if (!String(error.message).startsWith("D1_HTTP_400_CODES_7500_")) throw error;
      quickCheck = "provider-query-rejected";
    }
    stage = "verify-clean-foreign-keys";
    requireValue((await query(targetId, "PRAGMA foreign_key_check")).length === 0, "EU_SCHEMA_FOREIGN_KEYS_FAILED");
    const receipt = {
      schemaVersion: "azylgo.core-d1-eu-initialization.v1", result: "clean-eu-ready-not-cut-over",
      sourceId, sourcePreserved: true, sourceDataRead: false, oldAccountsCopied: false,
      targetId, targetName, jurisdiction: "eu", readReplication: "disabled", schema: "0039",
      migrationsApplied: files.length, quickCheck, foreignKeyCheck: "ok", workerBindingsChanged: false, dataRecorded: false,
    };
    await writeFile("core-d1-eu-copy.json", `${JSON.stringify(receipt, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    console.log(JSON.stringify(receipt));
    return;
  }
  if (process.env.D1_COPY_OPERATION === "inspect-failed-import") {
    stage = "inspect-failed-import";
    targetId = process.env.EXISTING_TARGET_ID;
    requireValue(targetId === "87d81b73-383e-485d-90f1-d33df863455a", "EXACT_EXISTING_TARGET_REQUIRED");
    const target = await api(`/${targetId}`);
    requireValue(target.name === targetName && target.jurisdiction === "eu", "TARGET_IDENTITY_MISMATCH");
    const current = await api(`/${targetId}/time_travel/bookmark`);
    const imported = await api(`/${targetId}/import`, { action: "poll", current_bookmark: current.bookmark });
    const currentSchema = await query(targetId, "SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 7) != 'sqlite_' AND substr(name, 1, 4) != '_cf_'");
    console.log(JSON.stringify({ stage, targetId, status: imported.status ?? "pending", tableCount: currentSchema[0]?.table_count, ...importErrorClass(imported), sourcePreserved: true, workerBindingsChanged: false }));
    return;
  }
  stage = "inspect-source";
  const source = await api(`/${sourceId}`);
  requireValue(source.uuid === sourceId && source.name === sourceName, "SOURCE_IDENTITY_MISMATCH");
  requireValue(Number.isSafeInteger(source.file_size) && source.file_size <= limit, "SOURCE_TOO_LARGE_FOR_BOUNDED_COPY");
  const before = await snapshot(sourceId);
  stage = "source-bookmark";
  const bookmark = await api(`/${sourceId}/time_travel/bookmark`);
  requireValue(typeof bookmark.bookmark === "string" && bookmark.bookmark.length > 0, "SOURCE_BOOKMARK_MISSING");

  stage = "create-eu-target";
  const databases = await api("?page=1&per_page=100");
  requireValue(Array.isArray(databases) && databases.length < 100, "DATABASE_INVENTORY_INCOMPLETE");
  requireValue(!databases.some((database) => database.name === targetName), "TARGET_ALREADY_EXISTS_NO_OVERWRITE");
  const created = await api("", { name: targetName, jurisdiction: "eu" });
  requireValue(uuid.test(created.uuid) && created.uuid !== sourceId, "TARGET_IDENTITY_INVALID");
  targetId = created.uuid;
  requireValue(created.name === targetName && created.jurisdiction === "eu", "TARGET_NOT_HARD_EU");
  await api(`/${targetId}`, { read_replication: { mode: "disabled" } }, "PUT");
  const target = await api(`/${targetId}`);
  requireValue(target.jurisdiction === "eu" && target.read_replication?.mode === "disabled", "TARGET_EU_BOUNDARY_UNCONFIRMED");
  console.log(JSON.stringify({ stage: "eu-target-created", targetId, targetName, jurisdiction: "eu", sourcePreserved: true }));

  stage = "export-source";
  const exported = await poll(`/${sourceId}/export`, { output_format: "polling" }, "EXPORT");
  const response = await fetch(storageUrl(exported.result?.signed_url), {
    redirect: "error", signal: AbortSignal.timeout(60_000),
  });
  requireValue(response.ok, "EXPORT_DOWNLOAD_FAILED");
  requireValue(Number(response.headers.get("content-length") || 0) <= limit, "EXPORT_TOO_LARGE");
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    requireValue(bytes <= limit, "EXPORT_TOO_LARGE");
    chunks.push(chunk);
  }
  const sql = Buffer.concat(chunks);
  requireValue(sql.length > 0, "EXPORT_EMPTY");
  stage = "import-eu-target";
  const etag = createHash("md5").update(sql).digest("hex");
  const upload = await api(`/${targetId}/import`, { action: "init", etag });
  requireValue(typeof upload.filename === "string", "IMPORT_FILENAME_MISSING");
  if (upload.upload_url) {
    const uploaded = await fetch(storageUrl(upload.upload_url), {
      method: "PUT", body: sql, redirect: "error", signal: AbortSignal.timeout(60_000),
    });
    requireValue(uploaded.ok, "IMPORT_UPLOAD_FAILED");
  }
  await poll(`/${targetId}/import`, { action: "ingest", etag, filename: upload.filename }, "IMPORT");
  sql.fill(0);
  for (const chunk of chunks) chunk.fill(0);

  stage = "verify-copy";
  const after = await snapshot(targetId);
  requireValue(digest(before) === digest(after), "COPIED_SCHEMA_OR_ROW_COUNTS_DIFFER");
  const integrity = await query(targetId, "PRAGMA quick_check");
  requireValue(integrity.length === 1 && Object.values(integrity[0])[0] === "ok", "COPY_INTEGRITY_FAILED");
  const foreignKeys = await query(targetId, "PRAGMA foreign_key_check");
  requireValue(foreignKeys.length === 0, "COPY_FOREIGN_KEYS_FAILED");
  const currentBookmark = await api(`/${sourceId}/time_travel/bookmark`);
  requireValue(currentBookmark.bookmark === bookmark.bookmark, "SOURCE_CHANGED_DURING_COPY_NO_CUTOVER");
  const receipt = {
    schemaVersion: "azylgo.core-d1-eu-copy.v1", result: "copy-ready-not-cut-over",
    sourceId, sourceName, targetId, targetName, sourceBookmark: bookmark.bookmark,
    jurisdiction: "eu", readReplication: "disabled", sourcePreserved: true,
    workerBindingsChanged: false, tableCount: before.counts.length,
    rowCount: before.counts.reduce((sum, row) => sum + row.row_count, 0),
    copyVerified: true, schemaAndCountsDigest: digest(before), dataRecorded: false,
  };
  await writeFile("core-d1-eu-copy.json", `${JSON.stringify(receipt, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify(receipt));
}

try {
  await main();
} catch (error) {
  // Never print raw provider errors, signed URLs, SQL, credentials or user content.
  const code = /^[A-Z0-9_]+$/.test(error?.message || "") ? error.message : "PROVIDER_OPERATION_FAILED";
  console.error(JSON.stringify({ ok: false, stage, apiOperation, code, targetId, sourcePreserved: true, workerBindingsChanged: false, dataRecorded: false }));
  process.exitCode = 1;
}

import { env } from "cloudflare:workers";
import type { PortalUser } from "../lib/portal-auth";
import {
  IntakePiiCryptoError,
  decryptIntakePiiJson,
  decryptIntakePiiText,
  encryptIntakePiiJson,
  encryptIntakePiiText,
  isIntakePiiEnvelope,
  loadIntakePiiKeyring,
  type IntakePiiKeyring,
} from "../lib/intake-pii-crypto";
import {
  INTAKE_R1_SCHEMA_VERSION,
  buildIntakeR1State,
  emptyIntakeR1Input,
  isIntakeR1CountryCode,
  normalizeIntakeR1Input,
  validateIntakeR1,
  type IntakeR1Input,
  type IntakeR1SituationCorrection,
  type IntakeR1State,
  type IntakeR1Step,
  type IntakeR1Status,
} from "../lib/intake-r1";
import {
  findExistingPortalAccount,
  isIntakeR1SelfAccount,
  type PortalAccount,
} from "./portal";
import { ACCOUNT_DELETION_LOCKED_CODE } from "../lib/account-deletion-lock";
import { synchronizeDetentionSession } from "./detention-session";
import { resolveVersionedProcedureStatus } from "../lib/intake-procedure-compatibility";

type RuntimeEnv = CloudflareEnv & { DB?: D1Database };
type DraftRow = {
  id: string;
  version: number;
  status: IntakeR1Status;
  current_step: IntakeR1Step;
  location: IntakeR1Input["location"];
  housing: IntakeR1Input["housing"];
  protection_accepted: IntakeR1Input["protectionAccepted"];
  procedure_status: IntakeR1Input["protectionAccepted"];
  procedure_status_version: number | null;
  return_decision: IntakeR1Input["returnDecision"];
  identity_method: IntakeR1Input["identityMethod"];
  given_names: string;
  family_name: string;
  birth_date: string;
  tztc_number: string;
  tztc_issued_at: string;
  tztc_expires_at: string;
  stateless: number;
  phone_e164: string;
  legacy_imported: number;
  updated_at: string;
  submitted_at: string | null;
};
type StoredDraftRow = DraftRow & { country_code: string | null };
type RevisionRow = { version: number; payload_json: string };
type PiiMigrationRow = { envelope_version: string; key_id: string };
type ReadyDraftRow = { id: string; envelope_version: string | null; key_id: string | null };

type Migration = { version: number; statements: readonly string[] };
const INTAKE_R1_RUNTIME_SCHEMA_VERSION = 4;
const MIGRATIONS: readonly Migration[] = [{
  version: 1,
  statements: [
    `CREATE TABLE IF NOT EXISTS intake_r1_drafts (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL UNIQUE,
      schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version = 1),
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','documents')),
      current_step TEXT NOT NULL DEFAULT 'location' CHECK (current_step IN
        ('location','housing','protection','return_decision','identity_method','identity','citizenship','phone','summary','documents')),
      location TEXT CHECK (location IS NULL OR location IN ('liberty','detention')),
      housing TEXT CHECK (housing IS NULL OR housing IN ('open_centre','private_accommodation','no_stable_housing')),
      protection_accepted TEXT CHECK (protection_accepted IS NULL OR protection_accepted IN ('yes','no')),
      return_decision TEXT CHECK (return_decision IS NULL OR return_decision IN ('yes','no','unknown')),
      identity_method TEXT CHECK (identity_method IS NULL OR identity_method IN ('manual','photo','no_tztc')),
      given_names TEXT NOT NULL DEFAULT '',
      family_name TEXT NOT NULL DEFAULT '',
      birth_date TEXT NOT NULL DEFAULT '',
      tztc_number TEXT NOT NULL DEFAULT '',
      tztc_issued_at TEXT NOT NULL DEFAULT '',
      tztc_expires_at TEXT NOT NULL DEFAULT '',
      stateless INTEGER NOT NULL DEFAULT 0 CHECK (stateless IN (0,1)),
      phone_e164 TEXT NOT NULL DEFAULT '',
      legacy_imported INTEGER NOT NULL DEFAULT 0 CHECK (legacy_imported IN (0,1)),
      last_mutation_id TEXT NOT NULL,
      submitted_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    )`,
    "CREATE INDEX IF NOT EXISTS intake_r1_draft_status_idx ON intake_r1_drafts(status, updated_at)",
    `CREATE TABLE IF NOT EXISTS intake_r1_citizenships (
      draft_id TEXT NOT NULL,
      position INTEGER NOT NULL CHECK (position >= 0),
      country_code TEXT NOT NULL CHECK (length(country_code) = 2 AND upper(country_code) = country_code),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (draft_id, country_code),
      UNIQUE (draft_id, position),
      FOREIGN KEY (draft_id) REFERENCES intake_r1_drafts(id) ON DELETE CASCADE
    )`,
    "CREATE INDEX IF NOT EXISTS intake_r1_citizenship_draft_idx ON intake_r1_citizenships(draft_id, position)",
    `CREATE TABLE IF NOT EXISTS intake_r1_revisions (
      draft_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      account_id TEXT NOT NULL,
      mutation_id TEXT NOT NULL UNIQUE,
      change_kind TEXT NOT NULL CHECK (change_kind IN ('initialize','legacy_import','save','submit')),
      status TEXT NOT NULL CHECK (status IN ('draft','documents')),
      current_step TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (draft_id, version),
      FOREIGN KEY (draft_id) REFERENCES intake_r1_drafts(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    )`,
    "CREATE INDEX IF NOT EXISTS intake_r1_revision_account_idx ON intake_r1_revisions(account_id, created_at)",
  ],
}, {
  version: 2,
  statements: [
    `CREATE TABLE IF NOT EXISTS intake_r1_pii_migrations (
      draft_id TEXT PRIMARY KEY,
      envelope_version TEXT NOT NULL,
      key_id TEXT NOT NULL,
      migrated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (draft_id) REFERENCES intake_r1_drafts(id) ON DELETE CASCADE
    )`,
    "CREATE INDEX IF NOT EXISTS intake_r1_pii_migration_key_idx ON intake_r1_pii_migrations(envelope_version, key_id)",
  ],
}, {
  version: 3,
  statements: [
    `ALTER TABLE intake_r1_drafts ADD COLUMN procedure_status TEXT
      CHECK (procedure_status IS NULL OR procedure_status IN ('yes','no','unknown'))`,
    `UPDATE intake_r1_drafts SET procedure_status = protection_accepted
      WHERE procedure_status IS NULL AND protection_accepted IS NOT NULL`,
  ],
}, {
  version: 4,
  statements: [
    `ALTER TABLE intake_r1_drafts ADD COLUMN procedure_status_version INTEGER
      CHECK (procedure_status_version IS NULL OR procedure_status_version >= 1)`,
    `UPDATE intake_r1_drafts SET procedure_status_version = version
      WHERE procedure_status_version IS NULL
        AND procedure_status IS NOT NULL
        AND procedure_status IS protection_accepted`,
  ],
}];

let activeIntakeR1Database: D1Database | null = null;
let activeIntakeR1Bootstrap: Promise<void> | null = null;

export function ensureIntakeR1Schema(db: D1Database) {
  if (activeIntakeR1Database === db && activeIntakeR1Bootstrap) return activeIntakeR1Bootstrap;
  activeIntakeR1Database = db;
  const bootstrap = prepareIntakeR1Schema(db);
  activeIntakeR1Bootstrap = bootstrap.catch((error) => {
    if (activeIntakeR1Database === db) {
      activeIntakeR1Database = null;
      activeIntakeR1Bootstrap = null;
    }
    throw error;
  });
  return activeIntakeR1Bootstrap;
}

async function prepareIntakeR1Schema(db: D1Database) {
  try {
    const ready = await db.prepare(
      "SELECT version FROM intake_r1_schema_migrations WHERE version = ?",
    ).bind(INTAKE_R1_RUNTIME_SCHEMA_VERSION).first<{ version: number }>();
    if (ready) return;
  } catch {
    // A fresh database falls through to the idempotent bootstrap.
  }
  await bootstrapIntakeR1Schema(db);
}

async function bootstrapIntakeR1Schema(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS intake_r1_schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
  for (const migration of MIGRATIONS) {
    const applied = await db.prepare(
      "SELECT version FROM intake_r1_schema_migrations WHERE version = ?",
    ).bind(migration.version).first<{ version: number }>();
    if (applied) continue;
    await db.batch([
      ...migration.statements.map((statement) => db.prepare(statement)),
      db.prepare(
        "INSERT OR IGNORE INTO intake_r1_schema_migrations (version) VALUES (?)",
      ).bind(migration.version),
    ]);
  }
}

export class IntakeR1StorageError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly state?: IntakeR1State,
  ) {
    super(message);
    this.name = "IntakeR1StorageError";
  }
}

const PII_ENVELOPE_VERSION = "ag1";
const PII_MIGRATION_ATTEMPTS = 3;

type PiiDraftRow = Pick<
  DraftRow,
  | "id"
  | "version"
  | "given_names"
  | "family_name"
  | "birth_date"
  | "tztc_number"
  | "tztc_issued_at"
  | "tztc_expires_at"
  | "phone_e164"
>;

type StoredDraftPii = Omit<PiiDraftRow, "id" | "version">;

function draftPiiContext(draftId: string, field: keyof StoredDraftPii) {
  return `draft:${draftId}:field:${field}`;
}

function revisionPiiContext(draftId: string, version: number) {
  return `draft:${draftId}:revision:${version}:payload`;
}

function piiStorageFailure(error: unknown) {
  if (error instanceof IntakeR1StorageError) return error;
  const keyUnavailable = error instanceof IntakePiiCryptoError
    && error.code === "KEY_UNAVAILABLE";
  return new IntakeR1StorageError(
    keyUnavailable ? "PII_KEY_UNAVAILABLE" : "PII_DATA_UNAVAILABLE",
    keyUnavailable
      ? "Encrypted intake storage is temporarily unavailable."
      : "Encrypted intake data could not be read safely.",
    503,
  );
}

async function requirePii<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw piiStorageFailure(error);
  }
}

async function intakePiiKeyring() {
  return requirePii(() => loadIntakePiiKeyring());
}

async function encryptDraftPii(
  input: IntakeR1Input,
  draftId: string,
  keyring: IntakePiiKeyring,
): Promise<StoredDraftPii> {
  const [
    givenNames,
    familyName,
    birthDate,
    tztcNumber,
    tztcIssuedAt,
    tztcExpiresAt,
    phone,
  ] = await requirePii(() => Promise.all([
    encryptIntakePiiText(input.givenNames, draftPiiContext(draftId, "given_names"), keyring),
    encryptIntakePiiText(input.familyName, draftPiiContext(draftId, "family_name"), keyring),
    encryptIntakePiiText(input.birthDate, draftPiiContext(draftId, "birth_date"), keyring),
    encryptIntakePiiText(input.tztcNumber, draftPiiContext(draftId, "tztc_number"), keyring),
    encryptIntakePiiText(input.tztcIssuedAt, draftPiiContext(draftId, "tztc_issued_at"), keyring),
    encryptIntakePiiText(input.tztcExpiresAt, draftPiiContext(draftId, "tztc_expires_at"), keyring),
    encryptIntakePiiText(input.phone, draftPiiContext(draftId, "phone_e164"), keyring),
  ]));
  return {
    given_names: givenNames,
    family_name: familyName,
    birth_date: birthDate,
    tztc_number: tztcNumber,
    tztc_issued_at: tztcIssuedAt,
    tztc_expires_at: tztcExpiresAt,
    phone_e164: phone,
  };
}

async function decryptDraftPii(
  row: PiiDraftRow,
  keyring: IntakePiiKeyring,
) {
  const [
    givenNames,
    familyName,
    birthDate,
    tztcNumber,
    tztcIssuedAt,
    tztcExpiresAt,
    phone,
  ] = await requirePii(() => Promise.all([
    decryptIntakePiiText(row.given_names, draftPiiContext(row.id, "given_names"), keyring),
    decryptIntakePiiText(row.family_name, draftPiiContext(row.id, "family_name"), keyring),
    decryptIntakePiiText(row.birth_date, draftPiiContext(row.id, "birth_date"), keyring),
    decryptIntakePiiText(row.tztc_number, draftPiiContext(row.id, "tztc_number"), keyring),
    decryptIntakePiiText(row.tztc_issued_at, draftPiiContext(row.id, "tztc_issued_at"), keyring),
    decryptIntakePiiText(row.tztc_expires_at, draftPiiContext(row.id, "tztc_expires_at"), keyring),
    decryptIntakePiiText(row.phone_e164, draftPiiContext(row.id, "phone_e164"), keyring),
  ]));
  return {
    givenNames,
    familyName,
    birthDate,
    tztcNumber,
    tztcIssuedAt,
    tztcExpiresAt,
    phone,
  };
}

async function encryptedRevisionPayload(
  input: IntakeR1Input,
  currentStep: IntakeR1Step,
  status: IntakeR1Status,
  draftId: string,
  version: number,
  keyring: IntakePiiKeyring,
  audit?: {
    kind: "situation_correction";
    previous: Pick<IntakeR1Input, "location" | "protectionAccepted">;
    next: Pick<IntakeR1Input, "location" | "protectionAccepted">;
  },
) {
  return requirePii(() => encryptIntakePiiJson({
    schemaVersion: INTAKE_R1_SCHEMA_VERSION,
    status,
    currentStep,
    input,
    ...(audit ? { audit } : {}),
  }, revisionPiiContext(draftId, version), keyring));
}

async function migrateStoredPiiValue(
  stored: string,
  context: string,
  keyring: IntakePiiKeyring,
) {
  if (stored === "") return "";
  if (isIntakePiiEnvelope(stored)) {
    const plaintext = await decryptIntakePiiText(stored, context, keyring);
    if (stored.startsWith(`${PII_ENVELOPE_VERSION}.${keyring.currentId}.`)) {
      return stored;
    }
    return encryptIntakePiiText(plaintext, context, keyring);
  }
  if (/^ag[0-9]+\./.test(stored)) {
    throw new IntakePiiCryptoError("INVALID_ENVELOPE");
  }
  return encryptIntakePiiText(stored, context, keyring);
}

async function migrateRevisionPayload(
  row: RevisionRow,
  draftId: string,
  keyring: IntakePiiKeyring,
) {
  if (row.payload_json === "") {
    throw new IntakePiiCryptoError("DECRYPT_FAILED");
  }
  if (!isIntakePiiEnvelope(row.payload_json)) {
    try {
      JSON.parse(row.payload_json);
    } catch {
      throw new IntakePiiCryptoError("DECRYPT_FAILED");
    }
  }
  return migrateStoredPiiValue(
    row.payload_json,
    revisionPiiContext(draftId, row.version),
    keyring,
  );
}

async function ensureIntakePiiAtRest(
  db: D1Database,
  draftId: string,
  keyring: IntakePiiKeyring,
) {
  for (let attempt = 0; attempt < PII_MIGRATION_ATTEMPTS; attempt += 1) {
    const marker = await db.prepare(`SELECT envelope_version, key_id
      FROM intake_r1_pii_migrations WHERE draft_id = ?`
    ).bind(draftId).first<PiiMigrationRow>();
    if (
      marker?.envelope_version === PII_ENVELOPE_VERSION
      && marker.key_id === keyring.currentId
    ) {
      return;
    }

    const row = await db.prepare(`SELECT id, version, given_names, family_name,
      birth_date, tztc_number, tztc_issued_at, tztc_expires_at, phone_e164
      FROM intake_r1_drafts WHERE id = ?`
    ).bind(draftId).first<PiiDraftRow>();
    if (!row) {
      throw new IntakeR1StorageError(
        "DRAFT_NOT_FOUND",
        "Intake draft was not found.",
        404,
      );
    }
    const revisions = await db.prepare(`SELECT version, payload_json
      FROM intake_r1_revisions WHERE draft_id = ? ORDER BY version`
    ).bind(draftId).all<RevisionRow>();

    const migrated = await requirePii(async () => {
      const fields = await Promise.all([
        migrateStoredPiiValue(row.given_names, draftPiiContext(draftId, "given_names"), keyring),
        migrateStoredPiiValue(row.family_name, draftPiiContext(draftId, "family_name"), keyring),
        migrateStoredPiiValue(row.birth_date, draftPiiContext(draftId, "birth_date"), keyring),
        migrateStoredPiiValue(row.tztc_number, draftPiiContext(draftId, "tztc_number"), keyring),
        migrateStoredPiiValue(row.tztc_issued_at, draftPiiContext(draftId, "tztc_issued_at"), keyring),
        migrateStoredPiiValue(row.tztc_expires_at, draftPiiContext(draftId, "tztc_expires_at"), keyring),
        migrateStoredPiiValue(row.phone_e164, draftPiiContext(draftId, "phone_e164"), keyring),
      ]);
      const revisionPayloads = await Promise.all(
        revisions.results.map((revision) => migrateRevisionPayload(revision, draftId, keyring)),
      );
      return { fields, revisionPayloads };
    });

    const [
      givenNames,
      familyName,
      birthDate,
      tztcNumber,
      tztcIssuedAt,
      tztcExpiresAt,
      phone,
    ] = migrated.fields;
    const statements: D1PreparedStatement[] = [
      db.prepare(`UPDATE intake_r1_drafts SET
        given_names = ?, family_name = ?, birth_date = ?, tztc_number = ?,
        tztc_issued_at = ?, tztc_expires_at = ?, phone_e164 = ?
        WHERE id = ? AND version = ? AND given_names = ? AND family_name = ?
          AND birth_date = ? AND tztc_number = ? AND tztc_issued_at = ?
          AND tztc_expires_at = ? AND phone_e164 = ?`
      ).bind(
        givenNames,
        familyName,
        birthDate,
        tztcNumber,
        tztcIssuedAt,
        tztcExpiresAt,
        phone,
        draftId,
        row.version,
        row.given_names,
        row.family_name,
        row.birth_date,
        row.tztc_number,
        row.tztc_issued_at,
        row.tztc_expires_at,
        row.phone_e164,
      ),
    ];
    revisions.results.forEach((revision, index) => {
      const payload = migrated.revisionPayloads[index];
      if (payload === revision.payload_json) return;
      statements.push(db.prepare(`UPDATE intake_r1_revisions SET payload_json = ?
        WHERE draft_id = ? AND version = ? AND payload_json = ?`
      ).bind(payload, draftId, revision.version, revision.payload_json));
    });

    const prefix = `${PII_ENVELOPE_VERSION}.${keyring.currentId}.`;
    statements.push(db.prepare(`INSERT INTO intake_r1_pii_migrations
      (draft_id, envelope_version, key_id, migrated_at)
      SELECT id, ?, ?, CURRENT_TIMESTAMP FROM intake_r1_drafts
      WHERE id = ? AND version = ? AND given_names = ? AND family_name = ?
        AND birth_date = ? AND tztc_number = ? AND tztc_issued_at = ?
        AND tztc_expires_at = ? AND phone_e164 = ?
        AND NOT EXISTS (
          SELECT 1 FROM intake_r1_revisions
          WHERE draft_id = ? AND substr(payload_json, 1, ?) <> ?
        )
      ON CONFLICT(draft_id) DO UPDATE SET
        envelope_version = excluded.envelope_version,
        key_id = excluded.key_id,
        migrated_at = CURRENT_TIMESTAMP`
    ).bind(
      PII_ENVELOPE_VERSION,
      keyring.currentId,
      draftId,
      row.version,
      givenNames,
      familyName,
      birthDate,
      tztcNumber,
      tztcIssuedAt,
      tztcExpiresAt,
      phone,
      draftId,
      prefix.length,
      prefix,
    ));

    const results = await db.batch(statements);
    if (results.at(-1)?.meta.changes) return;
  }
  throw new IntakeR1StorageError(
    "PII_MIGRATION_CONFLICT",
    "The intake changed while encrypted storage was being prepared.",
    409,
  );
}

function database() {
  const db = (env as RuntimeEnv).DB;
  if (!db) {
    throw new IntakeR1StorageError(
      "DATABASE_UNAVAILABLE",
      "Intake storage is unavailable.",
      503,
    );
  }
  return db;
}

async function verifiedAccountId(user: PortalUser, preparedAccount?: PortalAccount) {
  if (!user.emailVerified) {
    throw new IntakeR1StorageError(
      "EMAIL_NOT_VERIFIED",
      "Verify the account email before onboarding.",
      403,
    );
  }
  const lookup = preparedAccount
    ? { account: preparedAccount, deletionLocked: false }
    : await findExistingPortalAccount(user);
  if (lookup.deletionLocked) {
    throw new IntakeR1StorageError(
      ACCOUNT_DELETION_LOCKED_CODE,
      "Account deletion is in progress.",
      410,
    );
  }
  if (!lookup.account || !isIntakeR1SelfAccount(lookup.account)) {
    throw new IntakeR1StorageError(
      "SELF_ACCOUNT_REQUIRED",
      "Choose the own-case account mode before using this intake.",
      403,
    );
  }
  return lookup.account.id;
}

function legacyInput(payload: Record<string, unknown>) {
  const input = emptyIntakeR1Input();
  if (payload.location === "at_liberty" || payload.location === "recently_released") {
    input.location = "liberty";
  } else if (payload.location === "detained") {
    input.location = "detention";
  }

  if (input.location === "liberty") {
    if (payload.accommodation === "open_centre") input.housing = "open_centre";
    else if (payload.accommodation === "outside_centre") input.housing = "private_accommodation";
    else if (payload.accommodation === "no_stable_place") input.housing = "no_stable_housing";
  }
  if (payload.applicationStatus === "accepted") input.protectionAccepted = "yes";
  else if (
    payload.applicationStatus === "not_applied"
    || payload.applicationStatus === "intent_not_accepted"
  ) {
    input.protectionAccepted = "no";
  }
  if (typeof payload.birthDate === "string") input.birthDate = payload.birthDate;
  if (input.location === "detention") input.identityMethod = "manual";
  else if (payload.idDocumentStatus === "none") input.identityMethod = "no_tztc";

  if (typeof payload.nationality === "string") {
    const code = payload.nationality.trim().toUpperCase();
    if (isIntakeR1CountryCode(code)) input.citizenships = [code];
  }
  return normalizeIntakeR1Input(input);
}

function legacyProtectionStorage(value: IntakeR1Input["protectionAccepted"]) {
  return value === "unknown" ? null : value;
}

async function readLegacySeed(db: D1Database, accountId: string) {
  const exists = await db.prepare(
    "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'v118_onboarding_drafts'",
  ).first<{ present: number }>();
  if (!exists) return { input: emptyIntakeR1Input(), imported: false };
  const row = await db.prepare(
    "SELECT payload_json FROM v118_onboarding_drafts WHERE account_id = ?",
  ).bind(accountId).first<{ payload_json: string }>();
  if (!row) return { input: emptyIntakeR1Input(), imported: false };
  try {
    const parsed: unknown = JSON.parse(row.payload_json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { input: emptyIntakeR1Input(), imported: false };
    }
    return {
      input: legacyInput(parsed as Record<string, unknown>),
      imported: true,
    };
  } catch {
    return { input: emptyIntakeR1Input(), imported: false };
  }
}

async function ensureDraft(
  db: D1Database,
  accountId: string,
  keyring: IntakePiiKeyring,
) {
  const existing = await db.prepare(
    "SELECT id FROM intake_r1_drafts WHERE account_id = ?",
  ).bind(accountId).first<{ id: string }>();
  if (existing) return existing.id;

  const seed = await readLegacySeed(db, accountId);
  const input = normalizeIntakeR1Input(seed.input);
  const currentStep = validateIntakeR1(input).nextStep;
  const id = crypto.randomUUID();
  const mutationId = crypto.randomUUID();
  const initialization = seed.imported ? "legacy_import" : "initialize";
  const pii = await encryptDraftPii(input, id, keyring);
  const revision = await encryptedRevisionPayload(
    input,
    currentStep,
    "draft",
    id,
    1,
    keyring,
  );
  const statements: D1PreparedStatement[] = [
    db.prepare(`INSERT INTO intake_r1_drafts (
      id, account_id, schema_version, version, status, current_step,
      location, housing, protection_accepted, procedure_status, procedure_status_version,
      return_decision, identity_method,
      given_names, family_name, birth_date, tztc_number, tztc_issued_at,
      tztc_expires_at, stateless, phone_e164, legacy_imported, last_mutation_id
    ) VALUES (?, ?, 1, 1, 'draft', ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id) DO NOTHING`).bind(
      id,
      accountId,
      currentStep,
      input.location,
      input.housing,
      legacyProtectionStorage(input.protectionAccepted),
      input.protectionAccepted,
      input.returnDecision,
      input.identityMethod,
      pii.given_names,
      pii.family_name,
      pii.birth_date,
      pii.tztc_number,
      pii.tztc_issued_at,
      pii.tztc_expires_at,
      input.stateless ? 1 : 0,
      pii.phone_e164,
      seed.imported ? 1 : 0,
      mutationId,
    ),
  ];
  statements.push(db.prepare(`INSERT OR IGNORE INTO intake_r1_citizenships
      (draft_id, position, country_code)
      SELECT d.id, CAST(j.key AS INTEGER), CAST(j.value AS TEXT)
      FROM intake_r1_drafts d, json_each(?) AS j
      WHERE d.id = ? AND d.last_mutation_id = ?`
    ).bind(JSON.stringify(input.citizenships), id, mutationId));
  statements.push(db.prepare(`INSERT OR IGNORE INTO intake_r1_revisions
    (draft_id, version, account_id, mutation_id, change_kind, status, current_step, payload_json)
    SELECT id, version, account_id, last_mutation_id, ?, status, current_step, ?
    FROM intake_r1_drafts WHERE id = ? AND last_mutation_id = ?`
  ).bind(initialization, revision, id, mutationId));
  statements.push(db.prepare(`INSERT OR IGNORE INTO intake_r1_pii_migrations
    (draft_id, envelope_version, key_id, migrated_at)
    SELECT id, ?, ?, CURRENT_TIMESTAMP FROM intake_r1_drafts
    WHERE id = ? AND last_mutation_id = ?`
  ).bind(PII_ENVELOPE_VERSION, keyring.currentId, id, mutationId));
  await db.batch(statements);

  const created = await db.prepare(
    "SELECT id FROM intake_r1_drafts WHERE account_id = ?",
  ).bind(accountId).first<{ id: string }>();
  if (!created) {
    throw new IntakeR1StorageError(
      "DRAFT_INITIALIZATION_FAILED",
      "Could not initialize intake.",
      503,
    );
  }
  return created.id;
}

async function readStoredDraft(
  db: D1Database,
  accountId: string,
  keyring: IntakePiiKeyring,
) {
  const stored = await db.prepare(`SELECT draft.id, draft.version, draft.status,
      draft.current_step, draft.location, draft.housing, draft.protection_accepted,
      draft.procedure_status, draft.procedure_status_version, draft.return_decision,
      draft.identity_method, draft.given_names, draft.family_name, draft.birth_date,
      draft.tztc_number, draft.tztc_issued_at, draft.tztc_expires_at, draft.stateless,
      draft.phone_e164, draft.legacy_imported, draft.updated_at, draft.submitted_at,
      citizenship.country_code
    FROM intake_r1_drafts draft
    LEFT JOIN intake_r1_citizenships citizenship ON citizenship.draft_id = draft.id
    WHERE draft.account_id = ?
    ORDER BY citizenship.position`
  ).bind(accountId).all<StoredDraftRow>();
  const row = stored.results[0];
  if (!row) {
    throw new IntakeR1StorageError(
      "DRAFT_NOT_FOUND",
      "Intake draft was not found.",
      404,
    );
  }
  const pii = await decryptDraftPii(row, keyring);
  const input: IntakeR1Input = {
    location: row.location,
    housing: row.housing,
    protectionAccepted: resolveVersionedProcedureStatus({
      version: row.version,
      protectionAccepted: row.protection_accepted,
      procedureStatus: row.procedure_status,
      procedureStatusVersion: row.procedure_status_version,
    }),
    returnDecision: row.return_decision,
    identityMethod: row.identity_method,
    givenNames: pii.givenNames,
    familyName: pii.familyName,
    birthDate: pii.birthDate,
    tztcNumber: pii.tztcNumber,
    tztcIssuedAt: pii.tztcIssuedAt,
    tztcExpiresAt: pii.tztcExpiresAt,
    citizenships: stored.results.flatMap((item) => item.country_code ? [item.country_code] : []),
    stateless: Boolean(row.stateless),
    phone: pii.phone,
  };
  return { input, row };
}

async function readState(
  db: D1Database,
  accountId: string,
  keyring: IntakePiiKeyring,
): Promise<IntakeR1State> {
  const { input, row } = await readStoredDraft(db, accountId, keyring);
  return stateFromStoredDraft(row, input);
}

function stateFromStoredDraft(row: DraftRow, input: IntakeR1Input) {
  return buildIntakeR1State({
    version: row.version,
    status: row.status,
    currentStep: row.current_step,
    input,
    updatedAt: row.updated_at,
    submittedAt: row.submitted_at,
    legacyImported: Boolean(row.legacy_imported),
  });
}

async function context(user: PortalUser, preparedAccount?: PortalAccount) {
  const accountId = await verifiedAccountId(user, preparedAccount);
  const db = database();
  const keyring = await intakePiiKeyring();
  await ensureIntakeR1Schema(db);
  const readyDraft = await db.prepare(`SELECT draft.id, migration.envelope_version, migration.key_id
    FROM intake_r1_drafts draft
    LEFT JOIN intake_r1_pii_migrations migration ON migration.draft_id = draft.id
    WHERE draft.account_id = ?`
  ).bind(accountId).first<ReadyDraftRow>();
  const draftId = readyDraft?.id ?? await ensureDraft(db, accountId, keyring);
  if (
    readyDraft?.envelope_version !== PII_ENVELOPE_VERSION
    || readyDraft.key_id !== keyring.currentId
  ) {
    await ensureIntakePiiAtRest(db, draftId, keyring);
  }
  return { accountId, db, draftId, keyring };
}

async function synchronizedState(
  user: PortalUser,
  db: D1Database,
  accountId: string,
  keyring: IntakePiiKeyring,
) {
  const state = await readState(db, accountId, keyring);
  await synchronizeDetentionSession(user, state.input.location);
  return state;
}

export async function getIntakeR1State(user: PortalUser, preparedAccount?: PortalAccount) {
  const { accountId, db, keyring } = await context(user, preparedAccount);
  return synchronizedState(user, db, accountId, keyring);
}

export type SaveIntakeR1Command = {
  expectedVersion: number;
  currentStep: IntakeR1Step;
  input: IntakeR1Input;
};

function requireVersion(expectedVersion: number) {
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw new IntakeR1StorageError(
      "INVALID_VERSION",
      "expectedVersion must be a positive integer.",
      400,
    );
  }
}

function versionConflict(state: IntakeR1State) {
  return new IntakeR1StorageError(
    "VERSION_CONFLICT",
    "The intake changed in another request. Reload the current state.",
    409,
    state,
  );
}

export async function saveIntakeR1Draft(
  user: PortalUser,
  command: SaveIntakeR1Command,
) {
  requireVersion(command.expectedVersion);
  if (command.currentStep === "documents") {
    throw new IntakeR1StorageError(
      "INVALID_STEP",
      "A draft cannot be saved at the documents step.",
      400,
    );
  }
  const { accountId, db, draftId, keyring } = await context(user);
  const input = normalizeIntakeR1Input(command.input);
  const targetVersion = command.expectedVersion + 1;
  const mutationId = crypto.randomUUID();
  const pii = await encryptDraftPii(input, draftId, keyring);
  const revision = await encryptedRevisionPayload(
    input,
    command.currentStep,
    "draft",
    draftId,
    targetVersion,
    keyring,
  );
  const statements: D1PreparedStatement[] = [
    db.prepare(`UPDATE intake_r1_drafts SET
      location = ?, housing = ?, protection_accepted = ?, procedure_status = ?,
      procedure_status_version = ?, return_decision = ?,
      identity_method = ?, given_names = ?, family_name = ?, birth_date = ?,
      tztc_number = ?, tztc_issued_at = ?, tztc_expires_at = ?, stateless = ?,
      phone_e164 = ?, current_step = ?, version = ?, last_mutation_id = ?,
      updated_at = CURRENT_TIMESTAMP
      WHERE account_id = ? AND version = ? AND status = 'draft'
        AND NOT EXISTS (
          SELECT 1 FROM intake_account_deletion_locks deletion_lock
          WHERE deletion_lock.auth_user_id = ?
        )`
    ).bind(
      input.location,
      input.housing,
      legacyProtectionStorage(input.protectionAccepted),
      input.protectionAccepted,
      targetVersion,
      input.returnDecision,
      input.identityMethod,
      pii.given_names,
      pii.family_name,
      pii.birth_date,
      pii.tztc_number,
      pii.tztc_issued_at,
      pii.tztc_expires_at,
      input.stateless ? 1 : 0,
      pii.phone_e164,
      command.currentStep,
      targetVersion,
      mutationId,
      accountId,
      command.expectedVersion,
      user.authUserId,
    ),
    db.prepare(`DELETE FROM intake_r1_citizenships
      WHERE draft_id = (
        SELECT id FROM intake_r1_drafts WHERE account_id = ? AND last_mutation_id = ?
      )`
    ).bind(accountId, mutationId),
  ];
  statements.push(db.prepare(`INSERT INTO intake_r1_citizenships
      (draft_id, position, country_code)
      SELECT d.id, CAST(j.key AS INTEGER), CAST(j.value AS TEXT)
      FROM intake_r1_drafts d, json_each(?) AS j
      WHERE d.account_id = ? AND d.last_mutation_id = ?`
    ).bind(JSON.stringify(input.citizenships), accountId, mutationId));
  statements.push(db.prepare(`INSERT OR IGNORE INTO intake_r1_revisions
    (draft_id, version, account_id, mutation_id, change_kind, status, current_step, payload_json)
    SELECT id, version, account_id, last_mutation_id, 'save', status, current_step, ?
    FROM intake_r1_drafts WHERE account_id = ? AND last_mutation_id = ?`
  ).bind(revision, accountId, mutationId));

  const results = await db.batch(statements);
  if (!results[0]?.meta.changes) {
    const lookup = await findExistingPortalAccount(user);
    if (lookup.deletionLocked) {
      throw new IntakeR1StorageError(
        ACCOUNT_DELETION_LOCKED_CODE,
        "Account deletion is in progress.",
        410,
      );
    }
    const current = await readState(db, accountId, keyring);
    if (current.status === "documents") {
      throw new IntakeR1StorageError(
        "INTAKE_ALREADY_SUBMITTED",
        "The onboarding is already complete.",
        409,
        current,
      );
    }
    throw versionConflict(current);
  }
  return synchronizedState(user, db, accountId, keyring);
}

export async function summarizeIntakeR1Draft(
  user: PortalUser,
  expectedVersion: number,
) {
  requireVersion(expectedVersion);
  const { accountId, db, keyring } = await context(user);
  const state = await readState(db, accountId, keyring);
  if (state.version !== expectedVersion) throw versionConflict(state);
  await synchronizeDetentionSession(user, state.input.location);
  return state;
}

export async function submitIntakeR1Draft(
  user: PortalUser,
  expectedVersion: number,
) {
  requireVersion(expectedVersion);
  const { accountId, db, draftId, keyring } = await context(user);
  const current = await readState(db, accountId, keyring);
  if (current.status === "documents") return current;
  if (current.version !== expectedVersion) throw versionConflict(current);
  if (!current.validation.complete) {
    throw new IntakeR1StorageError(
      "INTAKE_INCOMPLETE",
      "Complete the required onboarding fields before continuing.",
      422,
      current,
    );
  }

  const targetVersion = expectedVersion + 1;
  const mutationId = crypto.randomUUID();
  const revision = await encryptedRevisionPayload(
    current.input,
    "documents",
    "documents",
    draftId,
    targetVersion,
    keyring,
  );
  const results = await db.batch([
    db.prepare(`UPDATE intake_r1_drafts SET
      status = 'documents', current_step = 'documents', version = ?,
      procedure_status_version = ?,
      last_mutation_id = ?, submitted_at = COALESCE(submitted_at, CURRENT_TIMESTAMP),
      updated_at = CURRENT_TIMESTAMP
      WHERE account_id = ? AND version = ? AND status = 'draft'`
    ).bind(targetVersion, targetVersion, mutationId, accountId, expectedVersion),
    db.prepare(`INSERT OR IGNORE INTO intake_r1_revisions
      (draft_id, version, account_id, mutation_id, change_kind, status, current_step, payload_json)
      SELECT id, version, account_id, last_mutation_id, 'submit', status, current_step, ?
      FROM intake_r1_drafts WHERE account_id = ? AND last_mutation_id = ?`
    ).bind(revision, accountId, mutationId),
  ]);
  if (!results[0]?.meta.changes) {
    throw versionConflict(await readState(db, accountId, keyring));
  }
  return synchronizedState(user, db, accountId, keyring);
}

export type CorrectIntakeR1SituationCommand = IntakeR1SituationCorrection & {
  expectedVersion: number;
};

const SITUATION_CORRECTION_MUTATION_PREFIX = "situation_correction:";

function situationCorrectionMutationId(clientMutationId: string) {
  return `${SITUATION_CORRECTION_MUTATION_PREFIX}${clientMutationId}`;
}

async function existingSituationCorrection(
  db: D1Database,
  clientMutationId: string,
) {
  return db.prepare(`SELECT draft_id, version, mutation_id, account_id, payload_json
    FROM intake_r1_revisions WHERE mutation_id = ? LIMIT 1`
  ).bind(situationCorrectionMutationId(clientMutationId)).first<{
    draft_id: string;
    version: number;
    mutation_id: string;
    account_id: string;
    payload_json: string;
  }>();
}

async function situationCorrectionMatches(
  row: NonNullable<Awaited<ReturnType<typeof existingSituationCorrection>>>,
  accountId: string,
  command: IntakeR1SituationCorrection,
  keyring: IntakePiiKeyring,
) {
  if (row.account_id !== accountId) return false;
  const payload = await requirePii(() => decryptIntakePiiJson<{
    audit?: {
      kind?: string;
      next?: {
        location?: unknown;
        protectionAccepted?: unknown;
      };
    };
  }>(
    row.payload_json,
    revisionPiiContext(row.draft_id, row.version),
    keyring,
  ));
  return payload.audit?.kind === "situation_correction"
    && payload.audit.next?.location === command.location
    && payload.audit.next?.protectionAccepted === command.protectionAccepted;
}

export async function correctIntakeR1Situation(
  user: PortalUser,
  command: CorrectIntakeR1SituationCommand,
) {
  requireVersion(command.expectedVersion);
  const { accountId, db, draftId, keyring } = await context(user);
  const mutationId = situationCorrectionMutationId(command.mutationId);
  const previousMutation = await existingSituationCorrection(db, command.mutationId);
  if (previousMutation) {
    if (!await situationCorrectionMatches(previousMutation, accountId, command, keyring)) {
      throw new IntakeR1StorageError(
        "IDEMPOTENCY_CONFLICT",
        "This correction request identifier was already used.",
        409,
      );
    }
    return synchronizedState(user, db, accountId, keyring);
  }

  const stored = await readStoredDraft(db, accountId, keyring);
  const current = stateFromStoredDraft(stored.row, stored.input);
  if (current.status !== "documents") {
    throw new IntakeR1StorageError(
      "INTAKE_NOT_SUBMITTED",
      "Complete onboarding before correcting the submitted situation.",
      409,
      current,
    );
  }
  if (current.version !== command.expectedVersion) throw versionConflict(current);

  const targetVersion = command.expectedVersion + 1;
  const correctedInput: IntakeR1Input = {
    ...stored.input,
    location: command.location,
    protectionAccepted: command.protectionAccepted,
  };
  const revision = await encryptedRevisionPayload(
    correctedInput,
    "documents",
    "documents",
    draftId,
    targetVersion,
    keyring,
    {
      kind: "situation_correction",
      previous: {
        location: stored.input.location,
        protectionAccepted: stored.input.protectionAccepted,
      },
      next: {
        location: command.location,
        protectionAccepted: command.protectionAccepted,
      },
    },
  );
  const results = await db.batch([
    db.prepare(`UPDATE intake_r1_drafts SET
      location = ?, protection_accepted = ?, procedure_status = ?,
      procedure_status_version = ?,
      version = ?, last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE account_id = ? AND version = ? AND status = 'documents'
        AND NOT EXISTS (
          SELECT 1 FROM intake_r1_revisions WHERE mutation_id = ?
        )`
    ).bind(
      command.location,
      legacyProtectionStorage(command.protectionAccepted),
      command.protectionAccepted,
      targetVersion,
      targetVersion,
      mutationId,
      accountId,
      command.expectedVersion,
      mutationId,
    ),
    // The deployed v1 schema allowlists `save`; the encrypted audit payload
    // records the narrower post-submit correction without a destructive table rebuild.
    db.prepare(`INSERT INTO intake_r1_revisions
      (draft_id, version, account_id, mutation_id, change_kind, status, current_step, payload_json)
      SELECT id, version, account_id, last_mutation_id, 'save', status, current_step, ?
      FROM intake_r1_drafts WHERE account_id = ? AND last_mutation_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM intake_r1_revisions WHERE mutation_id = ?
        )`
    ).bind(revision, accountId, mutationId, mutationId),
  ]);
  if (!results[0]?.meta.changes) {
    const concurrentMutation = await existingSituationCorrection(db, command.mutationId);
    if (
      concurrentMutation
      && await situationCorrectionMatches(concurrentMutation, accountId, command, keyring)
    ) {
      return synchronizedState(user, db, accountId, keyring);
    }
    if (concurrentMutation) {
      throw new IntakeR1StorageError(
        "IDEMPOTENCY_CONFLICT",
        "This correction request identifier was already used.",
        409,
      );
    }
    throw versionConflict(await readState(db, accountId, keyring));
  }
  return synchronizedState(user, db, accountId, keyring);
}

export async function assertIntakeWorkspace(user: PortalUser, preparedAccount?: PortalAccount) {
  const { accountId, db, draftId } = await context(user, preparedAccount);
  const row = await db.prepare(
    "SELECT status, location FROM intake_r1_drafts WHERE id = ? AND account_id = ?",
  ).bind(draftId, accountId).first<{
    status: IntakeR1Status;
    location: IntakeR1Input["location"];
  }>();
  if (!row) {
    throw new IntakeR1StorageError(
      "DRAFT_NOT_FOUND",
      "Intake workspace was not found.",
      404,
    );
  }
  await synchronizeDetentionSession(user, row.location);
  return { accountId, intakeId: draftId, status: row.status };
}

export async function assertIntakeReady(user: PortalUser) {
  const workspace = await assertIntakeWorkspace(user);
  if (workspace.status !== "documents") {
    throw new IntakeR1StorageError(
      "INTAKE_NOT_READY",
      "Complete the required questions before sending documents for checking.",
      409,
    );
  }
  return { accountId: workspace.accountId, intakeId: workspace.intakeId };
}

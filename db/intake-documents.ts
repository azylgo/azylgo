import type { PortalUser } from "../lib/portal-auth";
import {
  INTAKE_DOCUMENT_MAX_FILES_PER_PACKAGE,
  INTAKE_DOCUMENT_MAX_PACKAGE_BYTES,
  INTAKE_DOCUMENT_PART_BYTES,
  INTAKE_DOCUMENT_REVIEW_TARGET_HOURS,
  INTAKE_DOCUMENT_RESERVATION_HOURS,
  IntakeDocumentError,
  intakeDocumentPartCount,
  intakeDocumentPartSize,
  safeIntakeDocumentFilename,
  type IntakeDocumentContentType,
  type IntakeDocumentTransport,
  type IntakeDocumentUploadMetadata,
  type IntakeDocumentUploadStatus,
} from "../lib/intake-documents";
import {
  IntakePiiCryptoError,
  decryptIntakePiiText,
  encryptIntakePiiText,
  isIntakePiiEnvelope,
  loadIntakePiiKeyring,
  type IntakePiiKeyring,
} from "../lib/intake-pii-crypto";
import { assertIntakeReady, assertIntakeWorkspace } from "./intake-r1";
import { portalDb, type PortalAccount } from "./portal";
import { ensureIntakeDocumentSchema } from "./intake-documents-bootstrap";

export type IntakeDocumentAuthority = { accountId: string; intakeId: string };

export type IntakeDocumentCaseRow = {
  id: string;
  intakeId: string;
  accountId: string;
  status: "collecting" | "waiting";
  latestSubmittedVersion: number;
  revision: number;
  firstSubmittedAt: string | null;
  lastSubmittedAt: string | null;
};

export type IntakeDocumentPackageRow = {
  id: string;
  caseId: string;
  accountId: string;
  version: number;
  kind: "initial" | "supplemental";
  status: "draft" | "submitted";
  revision: number;
  creationRequestId: string;
  submitRequestId: string | null;
  submittedAt: string | null;
  createdAt: string;
};

export type IntakeDocumentFileRow = {
  id: string;
  packageId: string;
  caseId: string;
  accountId: string;
  packageVersion: number;
  packageStatus: "draft" | "submitted";
  objectKey: string;
  originalFilename: string;
  declaredContentType: IntakeDocumentContentType;
  verifiedContentType: IntakeDocumentContentType | null;
  sizeBytes: number;
  transport: IntakeDocumentTransport;
  uploadStatus: IntakeDocumentUploadStatus;
  clientUploadId: string;
  r2UploadId: string | null;
  partSizeBytes: number;
  partCount: number;
  stateVersion: number;
  etag: string | null;
  objectVersion: string | null;
  failureCode: string;
  uploadExpiresAt: string;
  storedAt: string | null;
  createdAt: string;
  deleted: boolean;
};

export type IntakeDocumentPartRow = {
  partNumber: number;
  etag: string;
  sizeBytes: number;
};

export type IntakeDocumentState = {
  phase: "collecting" | "waiting";
  revision: number;
  latestSubmittedVersion: number;
  firstSubmittedAt: string | null;
  lastSubmittedAt: string | null;
  reviewDueAt: string | null;
  reviewOverdue: boolean;
  draftPackage: null | {
    id: string;
    version: number;
    kind: "initial" | "supplemental";
    revision: number;
    files: Array<{
      id: string;
      originalFilename: string;
      contentType: IntakeDocumentContentType;
      sizeBytes: number;
      status: IntakeDocumentUploadStatus | "deleted";
      uploadedParts: number;
      partCount: number;
      failureCode: string;
      createdAt: string;
      storedAt: string | null;
    }>;
  };
  submittedPackages: Array<{
    id: string;
    version: number;
    kind: "initial" | "supplemental";
    submittedAt: string;
    reviewDueAt: string;
    reviewOverdue: boolean;
    fileCount: number;
    totalBytes: number;
    files: Array<{
      id: string;
      originalFilename: string;
      contentType: IntakeDocumentContentType;
      sizeBytes: number;
      status: "stored" | "deleted";
      storedAt: string | null;
    }>;
  }>;
};

type CaseDbRow = {
  id: string; intake_id: string; account_id: string; status: "collecting" | "waiting";
  latest_submitted_version: number; revision: number; first_submitted_at: string | null;
  last_submitted_at: string | null;
};
type PackageDbRow = {
  id: string; case_id: string; account_id: string; version: number; kind: "initial" | "supplemental";
  status: "draft" | "submitted"; revision: number; creation_request_id: string;
  submit_request_id: string | null; submitted_at: string | null; created_at: string;
};
type FileDbRow = {
  id: string; package_id: string; case_id: string; account_id: string; package_version: number;
  package_status: "draft" | "submitted"; object_key: string; original_filename: string;
  declared_content_type: IntakeDocumentContentType; verified_content_type: IntakeDocumentContentType | null;
  size_bytes: number; transport: IntakeDocumentTransport; upload_status: IntakeDocumentUploadStatus;
  client_upload_id: string; r2_upload_id: string | null; part_size_bytes: number; part_count: number;
  state_version: number; etag: string | null; object_version: string | null; failure_code: string;
  upload_expires_at: string; stored_at: string | null; created_at: string; deleted: number;
};

const INTAKE_DOCUMENT_FILENAME_ENVELOPE_VERSION = "ag1";
const INTAKE_DOCUMENT_FILENAME_MIGRATION_ATTEMPTS = 3;

type StoredIntakeDocumentFilename = Pick<
  FileDbRow,
  "id" | "case_id" | "account_id" | "original_filename"
>;

function intakeDocumentFilenameContext(fileId: string) {
  return `intake-document-file:${fileId}:original-filename`;
}

function intakeDocumentFilenameFailure(error: unknown) {
  if (error instanceof IntakeDocumentError) return error;
  const retryable = !(error instanceof IntakePiiCryptoError)
    || error.code === "KEY_UNAVAILABLE";
  return new IntakeDocumentError(
    "STORAGE_UNAVAILABLE",
    "Encrypted document metadata is unavailable.",
    503,
    retryable,
  );
}

async function requireIntakeDocumentFilename<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    throw intakeDocumentFilenameFailure(error);
  }
}

async function intakeDocumentFilenameKeyring() {
  return requireIntakeDocumentFilename(() => loadIntakePiiKeyring());
}

export async function encryptIntakeDocumentFilenameForStorage(
  fileId: string,
  originalFilename: string,
  keyring: IntakePiiKeyring,
) {
  const normalized = safeIntakeDocumentFilename(originalFilename);
  return requireIntakeDocumentFilename(() => encryptIntakePiiText(
    normalized,
    intakeDocumentFilenameContext(fileId),
    keyring,
  ));
}

async function decodeStoredIntakeDocumentFilename(
  stored: string,
  fileId: string,
  keyring: IntakePiiKeyring,
) {
  if (!stored) throw new IntakePiiCryptoError("DECRYPT_FAILED");
  let plaintext: string;
  let currentEnvelope = false;
  if (isIntakePiiEnvelope(stored)) {
    plaintext = await decryptIntakePiiText(
      stored,
      intakeDocumentFilenameContext(fileId),
      keyring,
    );
    currentEnvelope = stored.startsWith(
      `${INTAKE_DOCUMENT_FILENAME_ENVELOPE_VERSION}.${keyring.currentId}.`,
    );
  } else {
    if (/^ag[0-9]+\./.test(stored)) {
      throw new IntakePiiCryptoError("INVALID_ENVELOPE");
    }
    plaintext = stored;
  }
  if (!plaintext) throw new IntakePiiCryptoError("DECRYPT_FAILED");
  const normalized = safeIntakeDocumentFilename(plaintext);
  return {
    originalFilename: normalized,
    replacement: currentEnvelope && normalized === plaintext
      ? null
      : await encryptIntakePiiText(
        normalized,
        intakeDocumentFilenameContext(fileId),
        keyring,
      ),
  };
}

export async function migrateIntakeDocumentFilenameAtRest(
  db: D1Database,
  input: StoredIntakeDocumentFilename,
  keyring: IntakePiiKeyring,
) {
  return requireIntakeDocumentFilename(async () => {
    let stored = input.original_filename;
    for (let attempt = 0; attempt < INTAKE_DOCUMENT_FILENAME_MIGRATION_ATTEMPTS; attempt += 1) {
      const decoded = await decodeStoredIntakeDocumentFilename(stored, input.id, keyring);
      if (!decoded.replacement) return decoded.originalFilename;
      const result = await db.prepare(
        `UPDATE intake_document_files SET original_filename = ?
         WHERE id = ? AND case_id = ? AND account_id = ? AND original_filename = ?`,
      ).bind(
        decoded.replacement,
        input.id,
        input.case_id,
        input.account_id,
        stored,
      ).run();
      if (result.meta.changes) return decoded.originalFilename;
      const current = await db.prepare(
        `SELECT original_filename FROM intake_document_files
         WHERE id = ? AND case_id = ? AND account_id = ?`,
      ).bind(input.id, input.case_id, input.account_id).first<{ original_filename: string }>();
      if (!current) throw new IntakePiiCryptoError("DECRYPT_FAILED");
      stored = current.original_filename;
    }
    throw new IntakePiiCryptoError("DECRYPT_FAILED");
  });
}

function mapCase(row: CaseDbRow): IntakeDocumentCaseRow {
  return {
    id: row.id, intakeId: row.intake_id, accountId: row.account_id, status: row.status,
    latestSubmittedVersion: Number(row.latest_submitted_version), revision: Number(row.revision),
    firstSubmittedAt: row.first_submitted_at, lastSubmittedAt: row.last_submitted_at,
  };
}
function mapPackage(row: PackageDbRow): IntakeDocumentPackageRow {
  return {
    id: row.id, caseId: row.case_id, accountId: row.account_id, version: Number(row.version),
    kind: row.kind, status: row.status, revision: Number(row.revision),
    creationRequestId: row.creation_request_id, submitRequestId: row.submit_request_id,
    submittedAt: row.submitted_at, createdAt: row.created_at,
  };
}
function mapFile(row: FileDbRow, originalFilename: string): IntakeDocumentFileRow {
  return {
    id: row.id, packageId: row.package_id, caseId: row.case_id, accountId: row.account_id,
    packageVersion: Number(row.package_version), packageStatus: row.package_status,
    objectKey: row.object_key, originalFilename,
    declaredContentType: row.declared_content_type, verifiedContentType: row.verified_content_type,
    sizeBytes: Number(row.size_bytes), transport: row.transport, uploadStatus: row.upload_status,
    clientUploadId: row.client_upload_id, r2UploadId: row.r2_upload_id,
    partSizeBytes: Number(row.part_size_bytes), partCount: Number(row.part_count),
    stateVersion: Number(row.state_version), etag: row.etag, objectVersion: row.object_version,
    failureCode: row.failure_code, uploadExpiresAt: row.upload_expires_at, storedAt: row.stored_at,
    createdAt: row.created_at, deleted: Boolean(row.deleted),
  };
}

export async function intakeDocumentAuthority(
  user: PortalUser,
  preparedAccount?: PortalAccount,
): Promise<IntakeDocumentAuthority> {
  if (!user.emailVerified) {
    throw new IntakeDocumentError(
      "EMAIL_NOT_VERIFIED",
      "Najpierw potwierdz adres e-mail.",
      403,
    );
  }
  const authority = await assertIntakeWorkspace(user, preparedAccount);
  await ensureIntakeDocumentSchema();
  return authority;
}

async function audit(
  accountId: string,
  action: string,
  targetId: string,
  metadata: Record<string, string | number | boolean> = {},
) {
  await portalDb().prepare(
    `INSERT INTO audit_events (id, actor_account_id, action, target_id, metadata_json)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(crypto.randomUUID(), accountId, action, targetId, JSON.stringify(metadata).slice(0, 2000)).run();
}

async function readCase(authority: IntakeDocumentAuthority) {
  const row = await portalDb().prepare(
    `SELECT id, intake_id, account_id, status, latest_submitted_version, revision,
      first_submitted_at, last_submitted_at
     FROM intake_document_cases WHERE intake_id = ? AND account_id = ?`,
  ).bind(authority.intakeId, authority.accountId).first<CaseDbRow>();
  return row ? mapCase(row) : null;
}

export async function ensureIntakeDocumentCase(authority: IntakeDocumentAuthority) {
  const existing = await readCase(authority);
  if (existing) return existing;
  const id = crypto.randomUUID();
  const result = await portalDb().prepare(
    `INSERT OR IGNORE INTO intake_document_cases (id, intake_id, account_id)
     VALUES (?, ?, ?)`,
  ).bind(id, authority.intakeId, authority.accountId).run();
  const created = await readCase(authority);
  if (!created) {
    throw new IntakeDocumentError("STORAGE_UNAVAILABLE", "Nie udalo sie otworzyc pakietu dokumentow.", 503, true);
  }
  if (result.meta.changes) await audit(authority.accountId, "intake.documents.case_created", created.id);
  return created;
}

async function packagesForCase(caseId: string, accountId: string) {
  const rows = await portalDb().prepare(
    `SELECT id, case_id, account_id, version, kind, status, revision, creation_request_id,
      submit_request_id, submitted_at, created_at
     FROM intake_document_packages WHERE case_id = ? AND account_id = ? ORDER BY version`,
  ).bind(caseId, accountId).all<PackageDbRow>();
  return rows.results.map(mapPackage);
}

async function filesForCase(caseId: string, accountId: string) {
  const rows = await portalDb().prepare(
    `SELECT f.id, f.package_id, f.case_id, f.account_id, p.version AS package_version,
      p.status AS package_status, f.object_key, f.original_filename, f.declared_content_type,
      f.verified_content_type, f.size_bytes, f.transport, f.upload_status, f.client_upload_id,
      f.r2_upload_id, f.part_size_bytes, f.part_count, f.state_version, f.etag, f.object_version,
      f.failure_code, f.upload_expires_at, f.stored_at, f.created_at,
      CASE WHEN t.file_id IS NULL THEN 0 ELSE 1 END AS deleted
     FROM intake_document_files f
     JOIN intake_document_packages p ON p.id = f.package_id
     LEFT JOIN intake_document_tombstones t ON t.file_id = f.id
     WHERE f.case_id = ? AND f.account_id = ? ORDER BY p.version, f.created_at, f.id`,
  ).bind(caseId, accountId).all<FileDbRow>();
  if (!rows.results.length) return [];
  const keyring = await intakeDocumentFilenameKeyring();
  return Promise.all(rows.results.map(async (row) => mapFile(
    row,
    await migrateIntakeDocumentFilenameAtRest(portalDb(), row, keyring),
  )));
}

async function activePackageUsage(packageId: string, accountId: string) {
  const row = await portalDb().prepare(
    `SELECT COUNT(*) AS file_count, COALESCE(SUM(f.size_bytes), 0) AS total_bytes
     FROM intake_document_files f
     LEFT JOIN intake_document_tombstones t ON t.file_id = f.id
     WHERE f.package_id = ? AND f.account_id = ? AND t.file_id IS NULL`,
  ).bind(packageId, accountId).first<{ file_count: number; total_bytes: number }>();
  return {
    fileCount: Number(row?.file_count ?? 0),
    totalBytes: Number(row?.total_bytes ?? 0),
  };
}

function assertPackageCapacity(
  usage: { fileCount: number; totalBytes: number },
  nextFileBytes: number,
) {
  if (usage.fileCount >= INTAKE_DOCUMENT_MAX_FILES_PER_PACKAGE) {
    throw new IntakeDocumentError("PACKAGE_FILE_LIMIT", "A package can contain at most 100 files.", 413);
  }
  if (usage.totalBytes + nextFileBytes > INTAKE_DOCUMENT_MAX_PACKAGE_BYTES) {
    throw new IntakeDocumentError("PACKAGE_SIZE_LIMIT", "A package can contain at most 2 GB.", 413);
  }
}

function reviewDeadline(value: string | null) {
  if (!value) return null;
  const timestamp = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const submittedAtMs = Date.parse(timestamp);
  if (!Number.isFinite(submittedAtMs)) return null;
  const dueAtMs = submittedAtMs + INTAKE_DOCUMENT_REVIEW_TARGET_HOURS * 60 * 60 * 1000;
  return { dueAt: new Date(dueAtMs).toISOString(), overdue: Date.now() > dueAtMs };
}

export async function getIntakeDocumentState(
  user: PortalUser,
  preparedAccount?: PortalAccount,
): Promise<IntakeDocumentState> {
  const authority = await intakeDocumentAuthority(user, preparedAccount);
  const documentCase = await readCase(authority);
  if (!documentCase) {
    return {
      phase: "collecting", revision: 0, latestSubmittedVersion: 0,
      firstSubmittedAt: null, lastSubmittedAt: null, reviewDueAt: null,
      reviewOverdue: false, draftPackage: null, submittedPackages: [],
    };
  }
  const [packages, files, partCounts] = await Promise.all([
    packagesForCase(documentCase.id, authority.accountId),
    filesForCase(documentCase.id, authority.accountId),
    portalDb().prepare(
      `SELECT p.file_id, COUNT(*) AS count FROM intake_document_upload_parts p
       JOIN intake_document_files f ON f.id = p.file_id
       WHERE f.case_id = ? AND f.account_id = ? GROUP BY p.file_id`,
    ).bind(documentCase.id, authority.accountId).all<{ file_id: string; count: number }>(),
  ]);
  const counts = new Map(partCounts.results.map((row) => [row.file_id, Number(row.count)]));
  const draft = packages.find((item) => item.status === "draft") ?? null;
  const currentReview = reviewDeadline(documentCase.lastSubmittedAt);
  return {
    phase: documentCase.status,
    revision: documentCase.revision,
    latestSubmittedVersion: documentCase.latestSubmittedVersion,
    firstSubmittedAt: documentCase.firstSubmittedAt,
    lastSubmittedAt: documentCase.lastSubmittedAt,
    reviewDueAt: currentReview?.dueAt ?? null,
    reviewOverdue: currentReview?.overdue ?? false,
    draftPackage: draft ? {
      id: draft.id, version: draft.version, kind: draft.kind, revision: draft.revision,
      files: files.filter((file) => file.packageId === draft.id).map((file) => ({
        id: file.id, originalFilename: file.originalFilename,
        contentType: file.verifiedContentType ?? file.declaredContentType,
        sizeBytes: file.sizeBytes, status: file.deleted ? "deleted" : file.uploadStatus,
        uploadedParts: counts.get(file.id) ?? 0, partCount: file.partCount,
        failureCode: file.failureCode, createdAt: file.createdAt, storedAt: file.storedAt,
      })),
    } : null,
    submittedPackages: packages.filter((item) => item.status === "submitted").map((item) => {
      const submittedAt = item.submittedAt ?? item.createdAt;
      const deadline = reviewDeadline(submittedAt);
      const packageFiles = files.filter((file) => file.packageId === item.id);
      const activeFiles = packageFiles.filter((file) => !file.deleted && file.uploadStatus === "stored");
      return {
        id: item.id, version: item.version, kind: item.kind,
        submittedAt,
        reviewDueAt: deadline?.dueAt ?? submittedAt,
        reviewOverdue: deadline?.overdue ?? false,
        fileCount: activeFiles.length,
        totalBytes: activeFiles.reduce((sum, file) => sum + file.sizeBytes, 0),
        files: packageFiles.map((file) => ({
          id: file.id,
          originalFilename: file.originalFilename,
          contentType: file.verifiedContentType ?? file.declaredContentType,
          sizeBytes: file.sizeBytes,
          status: file.deleted ? "deleted" as const : "stored" as const,
          storedAt: file.storedAt,
        })),
      };
    }),
  };
}

export async function ensureIntakeDocumentDraft(user: PortalUser, requestId: string) {
  const authority = await intakeDocumentAuthority(user);
  const documentCase = await ensureIntakeDocumentCase(authority);
  const packages = await packagesForCase(documentCase.id, authority.accountId);
  const byRequest = packages.find((item) => item.creationRequestId === requestId);
  if (byRequest) return byRequest;
  const existing = packages.find((item) => item.status === "draft");
  if (existing) return existing;

  const version = documentCase.latestSubmittedVersion + 1;
  const id = crypto.randomUUID();
  const result = await portalDb().prepare(
    `INSERT OR IGNORE INTO intake_document_packages
      (id, case_id, account_id, version, kind, creation_request_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(id, documentCase.id, authority.accountId, version, version === 1 ? "initial" : "supplemental", requestId).run();
  await portalDb().prepare(
    `UPDATE intake_document_cases SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND account_id = ? AND ? > 0`,
  ).bind(documentCase.id, authority.accountId, Number(result.meta.changes ?? 0)).run();
  const current = (await packagesForCase(documentCase.id, authority.accountId))
    .find((item) => item.status === "draft" || item.creationRequestId === requestId);
  if (!current) throw new IntakeDocumentError("CONFLICT", "Pakiet dokumentow zmienil sie. Odswiez strone.", 409, true);
  if (result.meta.changes) await audit(authority.accountId, "intake.documents.package_created", current.id, { version: current.version });
  return current;
}
async function ownedFile(
  authority: IntakeDocumentAuthority,
  fileId: string,
  existingKeyring?: IntakePiiKeyring,
) {
  const row = await portalDb().prepare(
    `SELECT f.id, f.package_id, f.case_id, f.account_id, p.version AS package_version,
      p.status AS package_status, f.object_key, f.original_filename, f.declared_content_type,
      f.verified_content_type, f.size_bytes, f.transport, f.upload_status, f.client_upload_id,
      f.r2_upload_id, f.part_size_bytes, f.part_count, f.state_version, f.etag, f.object_version,
      f.failure_code, f.upload_expires_at, f.stored_at, f.created_at,
      CASE WHEN t.file_id IS NULL THEN 0 ELSE 1 END AS deleted
     FROM intake_document_files f
     JOIN intake_document_packages p ON p.id = f.package_id
     JOIN intake_document_cases c ON c.id = f.case_id
     LEFT JOIN intake_document_tombstones t ON t.file_id = f.id
     WHERE f.id = ? AND f.account_id = ? AND c.intake_id = ?`,
  ).bind(fileId, authority.accountId, authority.intakeId).first<FileDbRow>();
  if (!row) throw new IntakeDocumentError("NOT_FOUND", "Nie znaleziono pliku.", 404);
  const keyring = existingKeyring ?? await intakeDocumentFilenameKeyring();
  return mapFile(
    row,
    await migrateIntakeDocumentFilenameAtRest(portalDb(), row, keyring),
  );
}

export async function getOwnedIntakeDocumentUpload(user: PortalUser, fileId: string) {
  return ownedFile(await intakeDocumentAuthority(user), fileId);
}

export async function reserveIntakeDocumentUpload(
  user: PortalUser,
  input: {
    packageId: string;
    clientUploadId: string;
    metadata: IntakeDocumentUploadMetadata;
    transport: IntakeDocumentTransport;
  },
) {
  const authority = await intakeDocumentAuthority(user);
  const existingRow = await portalDb().prepare(
    `SELECT id FROM intake_document_files WHERE account_id = ? AND client_upload_id = ?`,
  ).bind(authority.accountId, input.clientUploadId).first<{ id: string }>();
  if (existingRow) {
    const existing = await ownedFile(authority, existingRow.id);
    if (
      existing.packageId !== input.packageId
      || existing.originalFilename !== input.metadata.originalFilename
      || existing.declaredContentType !== input.metadata.contentType
      || existing.sizeBytes !== input.metadata.sizeBytes
    ) {
      throw new IntakeDocumentError("CONFLICT", "Ten identyfikator wysylki zostal juz uzyty.", 409);
    }
    return existing;
  }

  const packageRow = await portalDb().prepare(
    `SELECT p.id, p.case_id, p.status, p.version
     FROM intake_document_packages p JOIN intake_document_cases c ON c.id = p.case_id
     WHERE p.id = ? AND p.account_id = ? AND c.intake_id = ?`,
  ).bind(input.packageId, authority.accountId, authority.intakeId).first<{
    id: string; case_id: string; status: string; version: number;
  }>();
  if (!packageRow) throw new IntakeDocumentError("NOT_FOUND", "Nie znaleziono pakietu.", 404);
  if (packageRow.status !== "draft") {
    throw new IntakeDocumentError("CONFLICT", "Przekazany pakiet jest juz zamkniety.", 409);
  }

  assertPackageCapacity(
    await activePackageUsage(input.packageId, authority.accountId), input.metadata.sizeBytes);
  const id = crypto.randomUUID();
  const objectKey = `intake-r1/objects/${crypto.randomUUID().replaceAll("-", "")}`;
  const keyring = await intakeDocumentFilenameKeyring();
  const encryptedOriginalFilename = await encryptIntakeDocumentFilenameForStorage(
    id,
    input.metadata.originalFilename,
    keyring,
  );
  const partCount = input.transport === "direct_put"
    ? 1
    : intakeDocumentPartCount(input.metadata.sizeBytes);
  const results = await portalDb().batch([
    portalDb().prepare(
      `INSERT OR IGNORE INTO intake_document_files
        (id, package_id, case_id, account_id, object_key, original_filename,
         declared_content_type, size_bytes, transport, client_upload_id,
         part_size_bytes, part_count, upload_expires_at)
       SELECT ?, p.id, p.case_id, p.account_id, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', ?)
       FROM intake_document_packages p JOIN intake_document_cases c ON c.id = p.case_id
       WHERE p.id = ? AND p.account_id = ? AND p.status = 'draft' AND c.intake_id = ?
         AND (SELECT COUNT(*) FROM intake_document_files f
              LEFT JOIN intake_document_tombstones t ON t.file_id = f.id
              WHERE f.package_id = p.id AND f.account_id = p.account_id
                AND t.file_id IS NULL) < ?
         AND (SELECT COALESCE(SUM(f.size_bytes), 0) FROM intake_document_files f
              LEFT JOIN intake_document_tombstones t ON t.file_id = f.id
              WHERE f.package_id = p.id AND f.account_id = p.account_id
                AND t.file_id IS NULL) + ? <= ?`,
    ).bind(
      id, objectKey, encryptedOriginalFilename, input.metadata.contentType,
      input.metadata.sizeBytes, input.transport, input.clientUploadId,
      INTAKE_DOCUMENT_PART_BYTES, partCount, `+${INTAKE_DOCUMENT_RESERVATION_HOURS} hours`,
      input.packageId, authority.accountId, authority.intakeId,
      INTAKE_DOCUMENT_MAX_FILES_PER_PACKAGE,
      input.metadata.sizeBytes, INTAKE_DOCUMENT_MAX_PACKAGE_BYTES,
    ),
    portalDb().prepare(
      `UPDATE intake_document_packages SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND account_id = ?
         AND EXISTS (SELECT 1 FROM intake_document_files WHERE id = ? AND package_id = ?)`,
    ).bind(input.packageId, authority.accountId, id, input.packageId),
  ]);
  if (!results[0]?.meta.changes) {
    const racedRow = await portalDb().prepare(
      `SELECT id FROM intake_document_files WHERE account_id = ? AND client_upload_id = ?`,
    ).bind(authority.accountId, input.clientUploadId).first<{ id: string }>();
    if (racedRow) {
      const raced = await ownedFile(authority, racedRow.id);
      if (
        raced.packageId === input.packageId
        && raced.originalFilename === input.metadata.originalFilename
        && raced.declaredContentType === input.metadata.contentType
        && raced.sizeBytes === input.metadata.sizeBytes
      ) {
        return raced;
      }
      throw new IntakeDocumentError("CONFLICT", "Upload identifier was already used.", 409);
    }
    assertPackageCapacity(
      await activePackageUsage(input.packageId, authority.accountId), input.metadata.sizeBytes);
    throw new IntakeDocumentError(
      "CONFLICT",
      "The package changed before the upload was reserved.",
      409,
      true,
    );
  }
  const reserved = await ownedFile(authority, id, keyring);
  await audit(authority.accountId, "intake.documents.upload_reserved", id, {
    packageVersion: reserved.packageVersion,
    sizeBytes: reserved.sizeBytes,
    transport: reserved.transport,
  });
  return reserved;
}

export async function markIntakeDocumentUploadReady(
  user: PortalUser,
  fileId: string,
  r2UploadId: string | null,
) {
  const authority = await intakeDocumentAuthority(user);
  const result = await portalDb().prepare(
    `UPDATE intake_document_files SET upload_status = 'uploading', r2_upload_id = ?,
      state_version = state_version + 1, failure_code = '', updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND account_id = ? AND upload_status IN ('initializing','failed')
       AND NOT EXISTS (SELECT 1 FROM intake_document_tombstones WHERE file_id = ?)`,
  ).bind(r2UploadId, fileId, authority.accountId, fileId).run();
  const current = await ownedFile(authority, fileId);
  if (!result.meta.changes && current.uploadStatus !== "uploading" && current.uploadStatus !== "stored") {
    throw new IntakeDocumentError("CONFLICT", "Nie mozna rozpoczac tej wysylki.", 409);
  }
  return current;
}

export async function recordIntakeDocumentPart(
  user: PortalUser,
  fileId: string,
  partNumber: number,
  etag: string,
  sizeBytes: number,
) {
  const authority = await intakeDocumentAuthority(user);
  const file = await ownedFile(authority, fileId);
  if (file.deleted || file.uploadStatus !== "uploading") {
    throw new IntakeDocumentError("CONFLICT", "Ta wysylka nie przyjmuje juz czesci.", 409);
  }
  const expectedSize = file.transport === "direct_put"
    ? file.sizeBytes
    : intakeDocumentPartSize(file.sizeBytes, partNumber, file.partSizeBytes);
  if (sizeBytes !== expectedSize) {
    throw new IntakeDocumentError("UPLOAD_INCOMPLETE", "Czesc pliku ma nieprawidlowy rozmiar.", 409, true);
  }
  await portalDb().prepare(
    `INSERT INTO intake_document_upload_parts (file_id, part_number, etag, size_bytes)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(file_id, part_number) DO UPDATE SET
       etag = excluded.etag, size_bytes = excluded.size_bytes, updated_at = CURRENT_TIMESTAMP`,
  ).bind(file.id, partNumber, etag, sizeBytes).run();
  return listIntakeDocumentParts(user, file.id);
}

export async function listIntakeDocumentParts(user: PortalUser, fileId: string) {
  const authority = await intakeDocumentAuthority(user);
  await ownedFile(authority, fileId);
  const rows = await portalDb().prepare(
    `SELECT part_number, etag, size_bytes FROM intake_document_upload_parts
     WHERE file_id = ? ORDER BY part_number`,
  ).bind(fileId).all<{ part_number: number; etag: string; size_bytes: number }>();
  return rows.results.map((row) => ({
    partNumber: Number(row.part_number), etag: row.etag, sizeBytes: Number(row.size_bytes),
  } satisfies IntakeDocumentPartRow));
}

export async function storeCompletedIntakeDocument(
  user: PortalUser,
  fileId: string,
  result: { contentType: IntakeDocumentContentType; etag: string; objectVersion: string },
) {
  const authority = await intakeDocumentAuthority(user);
  const update = await portalDb().prepare(
    `UPDATE intake_document_files SET upload_status = 'stored', verified_content_type = ?,
      etag = ?, object_version = ?, stored_at = COALESCE(stored_at, CURRENT_TIMESTAMP),
      state_version = state_version + 1, failure_code = '', updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND account_id = ? AND upload_status IN ('initializing','uploading')
       AND NOT EXISTS (SELECT 1 FROM intake_document_tombstones WHERE file_id = ?)`,
  ).bind(result.contentType, result.etag, result.objectVersion, fileId, authority.accountId, fileId).run();
  const current = await ownedFile(authority, fileId);
  if (!update.meta.changes && current.uploadStatus !== "stored") {
    throw new IntakeDocumentError("CONFLICT", "Nie mozna zakonczyc tej wysylki.", 409);
  }
  if (update.meta.changes) {
    await audit(authority.accountId, "intake.documents.upload_stored", fileId, { sizeBytes: current.sizeBytes });
  }
  return current;
}

export async function failIntakeDocumentUpload(user: PortalUser, fileId: string, failureCode: string) {
  const authority = await intakeDocumentAuthority(user);
  await portalDb().prepare(
    `UPDATE intake_document_files SET upload_status = 'failed', failure_code = ?,
      state_version = state_version + 1, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND account_id = ? AND upload_status IN ('initializing','uploading')`,
  ).bind(failureCode.replace(/[^A-Z0-9_]/g, "").slice(0, 64), fileId, authority.accountId).run();
}

export async function tombstoneIntakeDocument(
  user: PortalUser,
  fileId: string,
  reason: "user_deleted" | "upload_cancelled" | "integrity_failed" | "withdrawal_requested" = "user_deleted",
) {
  const authority = await intakeDocumentAuthority(user);
  const file = await ownedFile(authority, fileId);
  const effectiveReason = file.packageStatus === "submitted"
    ? "withdrawal_requested"
    : reason;
  const inserted = await portalDb().prepare(
    `INSERT OR IGNORE INTO intake_document_tombstones (file_id, account_id, reason)
     VALUES (?, ?, ?)`,
  ).bind(file.id, authority.accountId, effectiveReason).run();
  if (inserted.meta.changes) {
    await portalDb().batch([
      portalDb().prepare(
        `INSERT OR IGNORE INTO intake_document_deletion_queue
          (id, file_id, object_key, next_attempt_at)
         VALUES (?, ?, ?, datetime('now', '+16 minutes'))`,
      ).bind(crypto.randomUUID(), file.id, file.objectKey),
      portalDb().prepare(
        `UPDATE intake_document_packages SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND account_id = ? AND status = 'draft'`,
      ).bind(file.packageId, authority.accountId),
    ]);
    const action = file.packageStatus === "submitted"
      ? "intake.documents.withdrawal_requested"
      : "intake.documents.file_deleted";
    await audit(authority.accountId, action, file.packageStatus === "submitted" ? "" : file.id);
  }
  return { ...file, deleted: true };
}

export async function submitIntakeDocumentPackage(
  user: PortalUser,
  input: { packageId: string; requestId: string; expectedRevision: number },
) {
  await assertIntakeReady(user);
  const authority = await intakeDocumentAuthority(user);
  const existing = await portalDb().prepare(
    `SELECT p.id, p.case_id, p.status, p.revision, p.version, p.submit_request_id
     FROM intake_document_packages p JOIN intake_document_cases c ON c.id = p.case_id
     WHERE p.id = ? AND p.account_id = ? AND c.intake_id = ?`,
  ).bind(input.packageId, authority.accountId, authority.intakeId).first<{
    id: string; case_id: string; status: string; revision: number; version: number; submit_request_id: string | null;
  }>();
  if (!existing) throw new IntakeDocumentError("NOT_FOUND", "Nie znaleziono pakietu.", 404);
  if (existing.status === "submitted") return getIntakeDocumentState(user);
  if (Number(existing.revision) !== input.expectedRevision) {
    throw new IntakeDocumentError("STALE_STATE", "Lista plikow zmienila sie. Sprawdz ja ponownie.", 409, true);
  }

  const results = await portalDb().batch([
    portalDb().prepare(
      `UPDATE intake_document_packages SET status = 'submitted', submit_request_id = ?,
        submitted_at = CURRENT_TIMESTAMP, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND account_id = ? AND status = 'draft' AND revision = ?
         AND EXISTS (
           SELECT 1 FROM intake_document_files f
           LEFT JOIN intake_document_tombstones t ON t.file_id = f.id
           WHERE f.package_id = intake_document_packages.id AND t.file_id IS NULL
             AND f.upload_status = 'stored'
         )
         AND NOT EXISTS (
           SELECT 1 FROM intake_document_files f
           LEFT JOIN intake_document_tombstones t ON t.file_id = f.id
           WHERE f.package_id = intake_document_packages.id AND t.file_id IS NULL
             AND f.upload_status != 'stored'
         )`,
    ).bind(input.requestId, input.packageId, authority.accountId, input.expectedRevision),
    portalDb().prepare(
      `UPDATE intake_document_cases SET status = 'waiting',
        latest_submitted_version = MAX(latest_submitted_version, ?),
        first_submitted_at = COALESCE(first_submitted_at, CURRENT_TIMESTAMP),
        last_submitted_at = CURRENT_TIMESTAMP, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND account_id = ?
         AND EXISTS (SELECT 1 FROM intake_document_packages WHERE id = ? AND submit_request_id = ? AND status = 'submitted')`,
    ).bind(Number(existing.version), existing.case_id, authority.accountId, input.packageId, input.requestId),
  ]);
  if (!results[0]?.meta.changes) {
    throw new IntakeDocumentError(
      "UPLOAD_INCOMPLETE",
      "Zaczekaj na zakonczenie wszystkich wysylek i dodaj co najmniej jeden plik.",
      409,
      true,
    );
  }
  await audit(authority.accountId, "intake.documents.package_submitted", input.packageId, {
    version: Number(existing.version),
  });
  return getIntakeDocumentState(user);
}

export async function pendingIntakeDocumentDeletions(user: PortalUser, limit = 10) {
  const authority = await intakeDocumentAuthority(user);
  const rows = await portalDb().prepare(
    `SELECT q.id, q.file_id, q.object_key, q.attempts
     FROM intake_document_deletion_queue q
     JOIN intake_document_files f ON f.id = q.file_id
     WHERE f.account_id = ? AND q.status IN ('pending','retry') AND q.next_attempt_at <= CURRENT_TIMESTAMP
     ORDER BY q.created_at LIMIT ?`,
  ).bind(authority.accountId, Math.max(1, Math.min(limit, 25))).all<{
    id: string; file_id: string; object_key: string; attempts: number;
  }>();
  return rows.results.map((row) => ({
    id: row.id, fileId: row.file_id, objectKey: row.object_key, attempts: Number(row.attempts),
  }));
}

export async function completeIntakeDocumentDeletion(
  user: PortalUser,
  queueId: string,
  fileId: string,
) {
  const authority = await intakeDocumentAuthority(user);
  await portalDb().batch([
    portalDb().prepare(
      `UPDATE intake_document_deletion_queue SET status = 'deleted', attempts = attempts + 1,
        last_error_code = '', updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND file_id = ?
         AND EXISTS (SELECT 1 FROM intake_document_files WHERE id = ? AND account_id = ?)`,
    ).bind(queueId, fileId, fileId, authority.accountId),
    portalDb().prepare(
      `UPDATE intake_document_tombstones SET object_deleted_at = COALESCE(object_deleted_at, CURRENT_TIMESTAMP)
       WHERE file_id = ? AND account_id = ?`,
    ).bind(fileId, authority.accountId),
  ]);
}

export async function retryIntakeDocumentDeletion(user: PortalUser, queueId: string, fileId: string) {
  const authority = await intakeDocumentAuthority(user);
  await portalDb().prepare(
    `UPDATE intake_document_deletion_queue SET status = 'retry', attempts = attempts + 1,
      last_error_code = 'R2_DELETE_FAILED',
      next_attempt_at = datetime('now', '+' || MIN(3600, 30 * (1 << MIN(attempts, 7))) || ' seconds'),
      updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND file_id = ?
       AND EXISTS (SELECT 1 FROM intake_document_files WHERE id = ? AND account_id = ?)`,
  ).bind(queueId, fileId, fileId, authority.accountId).run();
}

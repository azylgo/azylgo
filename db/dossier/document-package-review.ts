import {
  canonicalJson,
  decryptDossierJson,
  decryptDossierText,
  dossierKeyring,
  encryptDossierJson,
  encryptDossierText,
  opaqueId,
  sha256Hex,
} from "@/lib/server/crypto/dossier-envelope";
import { appendAudit } from "./audit";
import { DossierError } from "./errors";
import {
  PACKAGE_REVIEW_KIND,
  PACKAGE_REVIEW_TARGET_KIND,
  livePackage,
  nextPackageVersion,
  persistDocumentPackageVersion,
  planDocumentPackageJob,
  type DocumentPackagePlan,
  type PackageDisposition,
  type PackageDocumentPlan,
  type PackagePagePlan,
  type PackageWarningPlan,
} from "./document-package";
import { queueCommentTranslation } from "./message-translation";
import type { AuthorityContext, StaffPrincipal } from "./types";

export type PackageReviewContext = {
  db: D1Database;
  principal: StaffPrincipal;
  authority: AuthorityContext;
  review: {
    id: string;
    dossier_id: string;
    target_id: string;
    target_version: number | null;
    status: string;
    revision: number;
  };
  requestId: string;
  idempotencyKey: string;
  expectedRevision: number;
  body: Record<string, unknown>;
};

const DISPOSITIONS = new Set<PackageDisposition>([
  "included", "excluded_duplicate", "excluded_blank", "excluded_unreadable",
]);
const REQUEST_KINDS = new Set(["document", "page", "readable_copy", "question"]);
const MAX_STAFF_TEXT = 1_200;
const STAFF_LANGUAGE_TAG = "pl";

function requireOpaque(value: unknown, field: string) {
  if (typeof value !== "string" || !/^[A-Za-z0-9:_-]{8,180}$/.test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  return value;
}

function documentKey(value: unknown, field: string) {
  if (typeof value !== "string" || !/^[a-z0-9_]{1,64}$/.test(value)) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  return value;
}

function boundedText(value: unknown, field: string, maximum: number) {
  if (typeof value !== "string") throw new DossierError("BAD_REQUEST", `${field} is required.`);
  const normalized = value.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > maximum) {
    throw new DossierError("BAD_REQUEST", `${field} is invalid.`);
  }
  return normalized;
}

function casDossier(db: D1Database, dossierId: string, expected: number, mutation: string) {
  return db.prepare(`UPDATE dossiers SET revision = revision + 1,
      last_mutation_id = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND revision = ? AND status = 'active'`
  ).bind(mutation, dossierId, expected);
}

async function assertCas(db: D1Database, dossierId: string, result: D1Result<unknown> | undefined) {
  if (Number(result?.meta.changes ?? 0)) return;
  const row = await db.prepare("SELECT revision, status FROM dossiers WHERE id = ?")
    .bind(dossierId).first<{ revision: number; status: string }>();
  if (!row) throw new DossierError("NOT_FOUND", "The dossier was not found.", 404);
  if (row.status !== "active") throw new DossierError("DOSSIER_LOCKED", "The dossier is locked.", 423);
  throw new DossierError("PRECONDITION_FAILED", "The dossier changed concurrently.", 412, {
    currentVersion: row.revision,
    retryable: true,
  });
}

async function auditPackage(context: PackageReviewContext, input: {
  action: string;
  targetId: string;
  metadata?: Readonly<Record<string, string | number | boolean | null>>;
}) {
  await appendAudit({
    db: context.db,
    principal: context.principal,
    dossierId: context.review.dossier_id,
    capability: context.authority.capability,
    purposeKey: context.authority.purposeKey,
    action: input.action,
    targetKind: PACKAGE_REVIEW_TARGET_KIND,
    targetId: input.targetId,
    targetVersion: context.expectedRevision + 1,
    outcome: "succeeded",
    requestId: context.requestId,
    idempotencyKey: context.idempotencyKey,
    metadata: input.metadata ?? {},
  });
}

type StoredPackage = {
  id: string;
  dossier_id: string;
  upload_session_id: string;
  version: number;
  status: string;
  source_page_count: number;
};

async function requireProposedPackage(context: PackageReviewContext): Promise<StoredPackage> {
  const row = await context.db.prepare(`SELECT id, dossier_id, upload_session_id, version,
      status, source_page_count
    FROM dossier_document_packages WHERE id = ? AND dossier_id = ?`
  ).bind(context.review.target_id, context.review.dossier_id).first<StoredPackage>();
  if (!row) throw new DossierError("NOT_FOUND", "The document package was not found.", 404);
  if (row.status !== "proposed") {
    throw new DossierError("CONFLICT", "This package version is no longer open.", 409);
  }
  return row;
}

export async function readPackageReview(db: D1Database, input: {
  dossierId: string;
  packageId: string;
}) {
  const stored = await db.prepare(`SELECT id, upload_session_id, version, status, origin,
      source_page_count, accounted_page_count, document_count, excluded_page_count,
      warning_count, manifest_sha256, approved_at, created_at, updated_at
    FROM dossier_document_packages WHERE id = ? AND dossier_id = ?`
  ).bind(input.packageId, input.dossierId).first<Record<string, unknown>>();
  if (!stored) throw new DossierError("NOT_FOUND", "The document package was not found.", 404);
  const [documents, pages, warnings, requests] = await Promise.all([
    db.prepare(`SELECT id, document_key, position, classification_key,
        title_pl_encrypted, title_applicant_encrypted, applicant_language_tag, page_count
      FROM dossier_document_package_documents WHERE package_id = ? ORDER BY position`
    ).bind(input.packageId).all<Record<string, unknown>>(),
    db.prepare(`SELECT package_page.id, package_page.page_id, package_page.page_version_id,
        package_page.disposition, package_page.document_key, package_page.position,
        package_page.rotation_degrees, package_page.duplicate_of_page_id,
        package_page.reason_key, package_page.source_ordinal,
        page.source_asset_id, page.source_page_number, version.quality_status
      FROM dossier_document_package_pages package_page
      JOIN dossier_pages page ON page.id = package_page.page_id
      JOIN dossier_page_versions version ON version.id = package_page.page_version_id
      WHERE package_page.package_id = ? ORDER BY package_page.source_ordinal`
    ).bind(input.packageId).all<Record<string, unknown>>(),
    db.prepare(`SELECT id, warning_kind, severity, page_id, document_key, detail_encrypted
      FROM dossier_document_package_warnings WHERE package_id = ? ORDER BY created_at, id`
    ).bind(input.packageId).all<Record<string, unknown>>(),
    db.prepare(`SELECT request.id, request.request_encrypted, request.response_encrypted,
        request.request_kind, request.status, request.document_key, request.page_id,
        request.response_upload_session_id, request.due_on, request.created_at,
        request.answered_at,
        (SELECT response_package.id FROM dossier_document_packages response_package
          WHERE response_package.upload_session_id = request.response_upload_session_id
            AND response_package.status <> 'superseded'
          ORDER BY response_package.version DESC LIMIT 1) AS response_package_id,
        (SELECT response_review.id FROM dossier_review_items response_review
          JOIN dossier_document_packages response_package
            ON response_package.id = response_review.target_id
          WHERE response_package.upload_session_id = request.response_upload_session_id
            AND response_review.target_kind = ?
            AND response_review.status IN ('open','claimed')
          ORDER BY response_package.version DESC LIMIT 1) AS response_review_id
      FROM dossier_information_requests request
      WHERE request.package_id = ? ORDER BY request.created_at, request.id`
    ).bind(PACKAGE_REVIEW_TARGET_KIND, input.packageId).all<Record<string, unknown>>(),
  ]);
  const keyring = await dossierKeyring();
  return {
    id: stored.id,
    uploadSessionId: stored.upload_session_id,
    version: Number(stored.version),
    status: stored.status,
    origin: stored.origin,
    manifestSha256: stored.manifest_sha256,
    counts: {
      sourcePages: Number(stored.source_page_count),
      accountedPages: Number(stored.accounted_page_count),
      documents: Number(stored.document_count),
      excludedPages: Number(stored.excluded_page_count),
      warnings: Number(stored.warning_count),
    },
    approvedAt: stored.approved_at,
    createdAt: stored.created_at,
    updatedAt: stored.updated_at,
    documents: await Promise.all(documents.results.map(async (row) => ({
      documentKey: row.document_key,
      position: Number(row.position),
      classificationKey: row.classification_key,
      pageCount: Number(row.page_count),
      titlePl: await decryptDossierText(String(row.title_pl_encrypted), {
        dossierId: input.dossierId,
        kind: "document-package-title",
        id: String(row.id),
        version: 1,
      }, keyring),
      titleApplicant: row.title_applicant_encrypted
        ? await decryptDossierText(String(row.title_applicant_encrypted), {
            dossierId: input.dossierId,
            kind: "document-package-title-applicant",
            id: String(row.id),
            version: 1,
          }, keyring)
        : null,
      applicantLanguageTag: row.applicant_language_tag,
    }))),
    pages: pages.results.map((row) => ({
      pageId: row.page_id,
      pageVersionId: row.page_version_id,
      assetId: row.source_asset_id,
      sourcePageNumber: Number(row.source_page_number),
      sourceOrdinal: Number(row.source_ordinal),
      disposition: row.disposition,
      documentKey: row.document_key,
      position: row.position === null ? null : Number(row.position),
      rotationDegrees: Number(row.rotation_degrees),
      duplicateOfPageId: row.duplicate_of_page_id,
      reasonKey: row.reason_key,
      qualityStatus: row.quality_status,
    })),
    warnings: await Promise.all(warnings.results.map(async (row) => {
      const detail = await decryptDossierJson<{ kind: string; detail: string }>(
        String(row.detail_encrypted),
        {
          dossierId: input.dossierId,
          kind: "document-package-warning",
          id: String(row.id),
          version: 1,
        },
        keyring,
      ).catch(() => ({ kind: String(row.warning_kind), detail: "" }));
      return {
        id: row.id,
        kind: row.warning_kind,
        severity: row.severity,
        pageId: row.page_id,
        documentKey: row.document_key,
        detail: detail.detail,
      };
    })),
    requests: await Promise.all(requests.results.map(async (row) => {
      const request = await decryptDossierJson<{ text?: string }>(
        String(row.request_encrypted),
        {
          dossierId: input.dossierId,
          kind: "support_request",
          id: String(row.id),
          version: 1,
        },
        keyring,
      ).catch(() => ({ text: "" }));
      return {
        id: row.id,
        kind: row.request_kind,
        status: row.status,
        text: request.text ?? "",
        responseText: row.response_encrypted
          ? await decryptDossierText(String(row.response_encrypted), {
              dossierId: input.dossierId,
              kind: "support_response",
              id: String(row.id),
              version: 1,
            }, keyring)
          : null,
        documentKey: row.document_key,
        pageId: row.page_id,
        responseUploadSessionId: row.response_upload_session_id,
        responsePackageId: row.response_package_id,
        responseReviewId: row.response_review_id,
        dueOn: row.due_on,
        createdAt: row.created_at,
        answeredAt: row.answered_at,
      };
    })),
  };
}

function correctionPlan(input: {
  body: Record<string, unknown>;
  current: Awaited<ReturnType<typeof readPackageReview>>;
}): DocumentPackagePlan {
  const suppliedDocuments = input.body.documents;
  const suppliedPages = input.body.pages;
  if (!Array.isArray(suppliedDocuments) || !Array.isArray(suppliedPages)
    || suppliedDocuments.length > 200 || suppliedPages.length > 400) {
    throw new DossierError("BAD_REQUEST", "documents and pages are required.");
  }
  const documents: PackageDocumentPlan[] = suppliedDocuments.map((item, index) => {
    const record = item as Record<string, unknown>;
    return {
      documentKey: documentKey(record.documentKey, `documents.${index}.documentKey`),
      position: index,
      classificationKey: typeof record.classificationKey === "string"
        && /^[a-z][a-z0-9_.:-]{0,119}$/.test(record.classificationKey)
        ? record.classificationKey
        : "unknown",
      titlePl: boundedText(record.titlePl, `documents.${index}.titlePl`, 200),
      titleApplicant: typeof record.titleApplicant === "string" && record.titleApplicant.trim()
        ? boundedText(record.titleApplicant, `documents.${index}.titleApplicant`, 200)
        : null,
      applicantLanguageTag: typeof record.applicantLanguageTag === "string"
        && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(record.applicantLanguageTag)
        ? record.applicantLanguageTag
        : null,
      pageCount: 0,
    };
  });
  const keys = new Set(documents.map((document) => document.documentKey));
  if (keys.size !== documents.length) {
    throw new DossierError("BAD_REQUEST", "Every document key must be unique.");
  }
  const byPageId = new Map(input.current.pages.map((page) => [String(page.pageId), page]));
  if (suppliedPages.length !== input.current.pages.length) {
    throw new DossierError("CONFLICT", "Every source page must be accounted for exactly once.", 409);
  }
  const seen = new Set<string>();
  const pages: PackagePagePlan[] = suppliedPages.map((item, index) => {
    const record = item as Record<string, unknown>;
    const pageId = requireOpaque(record.pageId, `pages.${index}.pageId`);
    const source = byPageId.get(pageId);
    if (!source || seen.has(pageId)) {
      throw new DossierError("CONFLICT", "Every source page must be accounted for exactly once.", 409);
    }
    seen.add(pageId);
    const disposition = typeof record.disposition === "string"
      && DISPOSITIONS.has(record.disposition as PackageDisposition)
      ? record.disposition as PackageDisposition
      : "included";
    const rotation = Number(record.rotationDegrees ?? source.rotationDegrees);
    const key = disposition === "included"
      ? documentKey(record.documentKey, `pages.${index}.documentKey`)
      : null;
    if (key && !keys.has(key)) {
      throw new DossierError("BAD_REQUEST", `pages.${index}.documentKey is unknown.`);
    }
    return {
      pageId,
      pageVersionId: String(source.pageVersionId),
      sourceOrdinal: Number(source.sourceOrdinal),
      disposition,
      documentKey: key,
      position: null,
      rotationDegrees: rotation === 90 || rotation === 180 || rotation === 270 ? rotation : 0,
      duplicateOfPageId: disposition === "excluded_duplicate"
        && typeof record.duplicateOfPageId === "string" && byPageId.has(record.duplicateOfPageId)
        ? record.duplicateOfPageId
        : null,
      reasonKey: disposition === "included"
        ? null
        : (typeof record.reasonKey === "string" && /^[a-z][a-z0-9_]{0,60}$/.test(record.reasonKey)
            ? record.reasonKey
            : disposition.replace("excluded_", "")),
    };
  });
  for (const document of documents) {
    const group = pages
      .filter((page) => page.documentKey === document.documentKey)
      .sort((left, right) => left.sourceOrdinal - right.sourceOrdinal);
    group.forEach((page, position) => { page.position = position; });
    document.pageCount = group.length;
  }
  const empty = documents.filter((document) => document.pageCount === 0);
  if (empty.length) throw new DossierError("BAD_REQUEST", "A proposed document needs at least one page.");
  const warnings: PackageWarningPlan[] = input.current.warnings
    .filter((warning) => warning.kind !== "runtime_unavailable")
    .map((warning) => ({
      kind: warning.kind as PackageWarningPlan["kind"],
      severity: warning.severity as PackageWarningPlan["severity"],
      pageId: warning.pageId ? String(warning.pageId) : null,
      documentKey: warning.documentKey && keys.has(String(warning.documentKey))
        ? String(warning.documentKey)
        : null,
      detail: warning.detail,
    }));
  return { documents, pages, warnings };
}

/** A staff correction never overwrites a version; it publishes the next one. */
export async function correctDocumentPackage(context: PackageReviewContext) {
  const stored = await requireProposedPackage(context);
  const current = await readPackageReview(context.db, {
    dossierId: context.review.dossier_id,
    packageId: stored.id,
  });
  const plan = correctionPlan({ body: context.body, current });
  const mutation = `package.corrected:${context.principal.id}:${context.idempotencyKey}`;
  const casResult = await context.db.batch([
    casDossier(context.db, context.review.dossier_id, context.expectedRevision, mutation),
  ]);
  await assertCas(context.db, context.review.dossier_id, casResult[0]);
  const created = await persistDocumentPackageVersion({
    db: context.db,
    dossierId: context.review.dossier_id,
    uploadSessionId: stored.upload_session_id,
    version: await nextPackageVersion(context.db, stored.upload_session_id),
    origin: "staff_correction",
    createdByKind: "staff",
    createdById: context.principal.id,
    plan,
    supersedesPackageId: stored.id,
    mutationId: mutation,
  });
  await context.db.prepare(`UPDATE dossier_review_claims SET status = 'released',
      released_at = CURRENT_TIMESTAMP
    WHERE review_item_id = ? AND staff_id = ? AND status = 'active'`
  ).bind(context.review.id, context.principal.id).run();
  await auditPackage(context, {
    action: "document_package.corrected",
    targetId: created.packageId,
    metadata: {
      previous_package_version: stored.version,
      package_version: created.version,
      document_count: plan.documents.length,
      page_count: plan.pages.length,
    },
  });
  return {
    package: { id: created.packageId, version: created.version, status: "proposed" },
    reviewItemId: created.reviewId,
    dossierRevision: context.expectedRevision + 1,
  };
}

/**
 * One atomic approval: the manifest version is frozen, the proposed documents
 * become confirmed dossier documents with their page provenance, and the
 * normalized PDF of every document is queued. Originals are untouched.
 */
export async function approveDocumentPackage(context: PackageReviewContext) {
  const stored = await requireProposedPackage(context);
  const current = await readPackageReview(context.db, {
    dossierId: context.review.dossier_id,
    packageId: stored.id,
  });
  if (!current.documents.length) {
    throw new DossierError("CONFLICT", "An empty package cannot be approved.", 409);
  }
  const blocking = current.warnings.filter((warning) => warning.severity === "blocking");
  const acknowledged = context.body.acknowledgeWarnings === true;
  if (blocking.length && !acknowledged) {
    throw new DossierError(
      "CONFLICT",
      "Resolve or explicitly acknowledge every blocking warning before approval.",
      409,
      { fieldErrors: { acknowledgeWarnings: "required" } },
    );
  }
  const reasonKey = typeof context.body.reasonKey === "string"
    && /^[a-z][a-z0-9_.:-]{0,60}$/.test(context.body.reasonKey)
    ? context.body.reasonKey
    : "package_reviewed";
  const keyring = await dossierKeyring();
  const mutation = `package.approved:${context.principal.id}:${context.idempotencyKey}`;
  const guard = "EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)";
  const statements: D1PreparedStatement[] = [
    casDossier(context.db, context.review.dossier_id, context.expectedRevision, mutation),
    context.db.prepare(`UPDATE dossier_document_packages
      SET status = 'approved', approved_by_staff_id = ?, approved_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND status = 'proposed' AND ${guard}`
    ).bind(
      context.principal.id, stored.id, context.review.dossier_id,
      context.review.dossier_id, mutation,
    ),
  ];
  const processingJobs: string[] = [];
  const createdDocuments: Array<{ id: string; versionId: string; documentKey: string }> = [];
  for (const document of current.documents) {
    const currentDocumentKey = String(document.documentKey);
    const documentId = opaqueId("doc");
    const versionId = opaqueId("docv");
    const pageVersionIds = current.pages
      .filter((page) => page.documentKey === currentDocumentKey)
      .sort((left, right) => Number(left.position) - Number(right.position))
      .map((page) => String(page.pageVersionId));
    if (!pageVersionIds.length) continue;
    const titleEncrypted = await encryptDossierText(document.titlePl, {
      dossierId: context.review.dossier_id,
      kind: "document-title",
      id: versionId,
      version: 1,
    }, keyring);
    const manifestJson = canonicalJson({
      packageId: stored.id,
      packageVersion: stored.version,
      documentKey: currentDocumentKey,
      pageVersionIds,
    });
    const normalizedPdfJobId = opaqueId("job");
    const firstPage = current.pages.find((page) => page.documentKey === currentDocumentKey)!;
    statements.push(
      context.db.prepare(`INSERT INTO dossier_documents
          (id, dossier_id, status, created_by_account_id)
        SELECT ?, ?, 'confirmed', ? WHERE ${guard}`
      ).bind(
        documentId, context.review.dossier_id, context.principal.accountId,
        context.review.dossier_id, mutation,
      ),
      context.db.prepare(`INSERT INTO dossier_document_versions
          (id, document_id, version, title_encrypted, classification_key, manifest_json,
           manifest_sha256, confirmation_status, confirmed_by_account_id, confirmed_at,
           created_by_account_id)
        SELECT ?, ?, 1, ?, ?, ?, ?, 'reviewer_confirmed', ?, CURRENT_TIMESTAMP, ?
        WHERE EXISTS (SELECT 1 FROM dossier_documents WHERE id = ?)`
      ).bind(
        versionId, documentId, titleEncrypted, document.classificationKey, manifestJson,
        await sha256Hex(manifestJson), context.principal.accountId,
        context.principal.accountId, documentId,
      ),
    );
    pageVersionIds.forEach((pageVersionId, position) => {
      statements.push(context.db.prepare(`INSERT INTO dossier_document_version_pages
          (document_version_id, page_version_id, position)
        SELECT ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM dossier_document_versions WHERE id = ?)
          AND EXISTS (SELECT 1 FROM dossier_page_versions version
            JOIN dossier_pages page ON page.id = version.page_id
            WHERE version.id = ? AND page.dossier_id = ? AND page.status = 'active')`
      ).bind(versionId, pageVersionId, position, versionId, pageVersionId, context.review.dossier_id));
    });
    statements.push(context.db.prepare(`INSERT INTO dossier_processing_jobs
        (id, dossier_id, source_asset_id, stage, priority, input_version)
      SELECT ?, ?, ?, 'normalized_pdf', 80, ?
      WHERE EXISTS (SELECT 1 FROM dossier_document_versions WHERE id = ?)`
    ).bind(
      normalizedPdfJobId, context.review.dossier_id, firstPage.assetId,
      canonicalJson({ documentVersionId: versionId, pageVersionIds }), versionId,
    ));
    processingJobs.push(normalizedPdfJobId);
    createdDocuments.push({ id: documentId, versionId, documentKey: currentDocumentKey });
  }
  statements.push(
    context.db.prepare(`UPDATE dossier_review_items
      SET status = 'decided', revision = revision + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND dossier_id = ? AND status IN ('open','claimed') AND ${guard}`
    ).bind(
      context.review.id, context.review.dossier_id, context.review.dossier_id, mutation,
    ),
    context.db.prepare(`UPDATE dossier_review_claims SET status = 'completed',
        released_at = CURRENT_TIMESTAMP
      WHERE review_item_id = ? AND staff_id = ? AND status = 'active'`
    ).bind(context.review.id, context.principal.id),
    context.db.prepare(`INSERT INTO dossier_notifications
        (id, dossier_id, recipient_kind, recipient_id, notification_kind, resource_kind, resource_id)
      SELECT ?, dossier.id, 'account', dossier.owner_account_id, 'document_package_approved',
        'document_package', ?
      FROM dossiers dossier WHERE dossier.id = ? AND dossier.last_mutation_id = ?`
    ).bind(opaqueId("notice"), stored.id, context.review.dossier_id, mutation),
  );
  const results = await context.db.batch(statements);
  await assertCas(context.db, context.review.dossier_id, results[0]);
  if (Number(results[1]?.meta.changes ?? 0) !== 1) {
    throw new DossierError("CONFLICT", "The package changed before approval.", 409);
  }
  await recordApprovalDecision(context, stored, reasonKey);
  await auditPackage(context, {
    action: "document_package.approved",
    targetId: stored.id,
    metadata: {
      package_version: stored.version,
      document_count: createdDocuments.length,
      page_count: current.counts.sourcePages,
      acknowledged_blocking_warnings: blocking.length,
    },
  });
  return {
    package: { id: stored.id, version: stored.version, status: "approved" },
    documents: createdDocuments.map((document) => ({ id: document.id, status: "confirmed" })),
    processingJobs,
    dossierRevision: context.expectedRevision + 1,
  };
}

async function recordApprovalDecision(
  context: PackageReviewContext,
  stored: StoredPackage,
  reasonKey: string,
) {
  const qualificationId = context.authority.qualificationId;
  if (!qualificationId) return;
  const claim = await context.db.prepare(`SELECT id FROM dossier_review_claims
    WHERE review_item_id = ? AND staff_id = ? ORDER BY claimed_at DESC LIMIT 1`
  ).bind(context.review.id, context.principal.id).first<{ id: string }>();
  await context.db.prepare(`INSERT OR IGNORE INTO dossier_review_decisions
      (id, review_item_id, dossier_id, claim_id, reviewer_staff_id, qualification_id,
       decision, reason_key, target_hash)
    VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?)`
  ).bind(
    opaqueId("decision"), context.review.id, context.review.dossier_id, claim?.id ?? null,
    context.principal.id, qualificationId, reasonKey,
    await sha256Hex(`${stored.id}:${stored.version}`),
  ).run();
}

/**
 * A structured request for missing material. The request is linked to the
 * package and, when applicable, to a proposed document or a source page. It is
 * never closed automatically by an upload.
 */
export async function requestPackageMaterial(context: PackageReviewContext) {
  const stored = await requireProposedPackage(context);
  const requestKind = typeof context.body.requestKind === "string"
    && REQUEST_KINDS.has(context.body.requestKind)
    ? context.body.requestKind
    : null;
  if (!requestKind) throw new DossierError("BAD_REQUEST", "requestKind is invalid.");
  const text = boundedText(context.body.message, "message", MAX_STAFF_TEXT);
  const targetDocumentKey = context.body.documentKey === undefined || context.body.documentKey === null
    ? null
    : documentKey(context.body.documentKey, "documentKey");
  const targetPageId = context.body.pageId === undefined || context.body.pageId === null
    ? null
    : requireOpaque(context.body.pageId, "pageId");
  const dueOn = typeof context.body.dueOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(context.body.dueOn)
    ? context.body.dueOn
    : null;
  if (targetPageId) {
    const page = await context.db.prepare(`SELECT page_id FROM dossier_document_package_pages
      WHERE package_id = ? AND page_id = ?`
    ).bind(stored.id, targetPageId).first<{ page_id: string }>();
    if (!page) throw new DossierError("BAD_REQUEST", "pageId is not part of this package.");
  }
  const requestId = opaqueId("supportreq");
  const messageId = opaqueId("supportmsg");
  const keyring = await dossierKeyring();
  const requestEncrypted = await encryptDossierJson({
    kind: requestKind === "question" ? "question" : "document",
    requestKind,
    text,
    commentId: messageId,
  }, {
    dossierId: context.review.dossier_id,
    kind: "support_request",
    id: requestId,
    version: 1,
  }, keyring);
  const bodyEncrypted = await encryptDossierText(text, {
    dossierId: context.review.dossier_id,
    kind: "support_message",
    id: messageId,
    version: 1,
  }, keyring);
  const taskTitle = await encryptDossierText("support_conversation", {
    dossierId: context.review.dossier_id,
    kind: "task-title",
    id: `support_${context.review.dossier_id}`,
    version: 1,
  }, keyring);
  const mutation = `package.material_requested:${context.principal.id}:${context.idempotencyKey}`;
  const guard = "EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)";
  const results = await context.db.batch([
    casDossier(context.db, context.review.dossier_id, context.expectedRevision, mutation),
    context.db.prepare(`INSERT INTO dossier_comments
        (id, dossier_id, thread_kind, thread_id, author_kind, author_id,
         body_encrypted, source_language_tag)
      SELECT ?, ?, 'applicant_support', ?, 'staff', ?, ?, ? WHERE ${guard}`
    ).bind(
      messageId, context.review.dossier_id, context.review.dossier_id, context.principal.id,
      bodyEncrypted, STAFF_LANGUAGE_TAG, context.review.dossier_id, mutation,
    ),
    context.db.prepare(`INSERT INTO dossier_information_requests
        (id, dossier_id, review_item_id, requested_by_staff_id, request_encrypted,
         request_kind, package_id, document_key, page_id, due_on, review_item_target_kind)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM dossier_comments WHERE id = ?)`
    ).bind(
      requestId, context.review.dossier_id, context.review.id, context.principal.id,
      requestEncrypted, requestKind, stored.id, targetDocumentKey, targetPageId, dueOn,
      PACKAGE_REVIEW_TARGET_KIND, messageId,
    ),
    context.db.prepare(`INSERT INTO dossier_tasks
        (id, dossier_id, task_kind, title_encrypted, assignee_kind, assignee_id,
         status, created_by_kind, created_by_id)
      SELECT ?, ?, 'support_conversation', ?, 'queue', 'applicant_support', 'completed', 'staff', ?
      WHERE EXISTS (SELECT 1 FROM dossier_comments WHERE id = ?)
      ON CONFLICT(id) DO UPDATE SET status = 'completed', revision = revision + 1,
        updated_at = CURRENT_TIMESTAMP`
    ).bind(
      `support_${context.review.dossier_id}`, context.review.dossier_id, taskTitle,
      context.principal.id, messageId,
    ),
    context.db.prepare(`INSERT INTO dossier_notifications
        (id, dossier_id, recipient_kind, recipient_id, notification_kind, resource_kind, resource_id)
      SELECT ?, ?, 'account', dossier.owner_account_id, 'support_reply',
        'support_conversation', ?
      FROM dossiers dossier WHERE dossier.id = ?
        AND EXISTS (SELECT 1 FROM dossier_comments WHERE id = ?)`
    ).bind(
      opaqueId("notice"), context.review.dossier_id, context.review.dossier_id,
      context.review.dossier_id, messageId,
    ),
  ]);
  await assertCas(context.db, context.review.dossier_id, results[0]);
  if (Number(results[2]?.meta.changes ?? 0) !== 1) {
    throw new DossierError("CONFLICT", "The request was not stored.", 409);
  }
  const translationJobs = await queueCommentTranslation({
    db: context.db,
    dossierId: context.review.dossier_id,
    commentId: messageId,
    sourceLanguageTag: STAFF_LANGUAGE_TAG,
  });
  await auditPackage(context, {
    action: "document_package.material_requested",
    targetId: stored.id,
    metadata: {
      request_kind: requestKind,
      has_document_target: Boolean(targetDocumentKey),
      has_page_target: Boolean(targetPageId),
      has_due_date: Boolean(dueOn),
    },
  });
  return {
    request: {
      id: requestId,
      kind: requestKind,
      status: "open",
      packageId: stored.id,
      documentKey: targetDocumentKey,
      pageId: targetPageId,
      dueOn,
    },
    translationJobs,
    dossierRevision: context.expectedRevision + 1,
  };
}

/** Queues one more automatic pass. The current proposal stays visible until it is replaced. */
export async function reprocessDocumentPackage(context: PackageReviewContext) {
  const stored = await requireProposedPackage(context);
  const plan = await planDocumentPackageJob({
    dossierId: context.review.dossier_id,
    uploadSessionId: stored.upload_session_id,
    attempt: stored.version + 1,
  });
  const anchor = await context.db.prepare(`SELECT id FROM source_assets
    WHERE dossier_id = ? AND upload_session_id = ? AND status <> 'deleted'
    ORDER BY created_at, id LIMIT 1`
  ).bind(context.review.dossier_id, stored.upload_session_id).first<{ id: string }>();
  if (!anchor) throw new DossierError("CONFLICT", "The uploaded files are no longer available.", 409);
  const mutation = `package.reprocess:${context.principal.id}:${context.idempotencyKey}`;
  const guard = "EXISTS (SELECT 1 FROM dossiers WHERE id = ? AND last_mutation_id = ?)";
  const results = await context.db.batch([
    casDossier(context.db, context.review.dossier_id, context.expectedRevision, mutation),
    context.db.prepare(`INSERT OR IGNORE INTO dossier_processing_jobs
        (id, dossier_id, source_asset_id, stage, priority, input_version)
      SELECT ?, ?, ?, 'classification', 55, ? WHERE ${guard}`
    ).bind(
      plan.processingJobId, context.review.dossier_id, anchor.id, plan.inputVersion,
      context.review.dossier_id, mutation,
    ),
    context.db.prepare(`INSERT OR IGNORE INTO dossier_document_package_runs
        (id, dossier_id, upload_session_id, processing_job_id)
      SELECT ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM dossier_processing_jobs WHERE id = ?)`
    ).bind(
      plan.packageRunId, context.review.dossier_id, stored.upload_session_id,
      plan.processingJobId, plan.processingJobId,
    ),
  ]);
  await assertCas(context.db, context.review.dossier_id, results[0]);
  await auditPackage(context, {
    action: "document_package.reprocess_requested",
    targetId: stored.id,
    metadata: { package_version: stored.version },
  });
  return {
    package: { id: stored.id, version: stored.version, status: "proposed" },
    processingJobs: [plan.processingJobId],
    dossierRevision: context.expectedRevision + 1,
  };
}

export const PACKAGE_REVIEW_ACTIONS = Object.freeze({
  package_correct: correctDocumentPackage,
  package_approve: approveDocumentPackage,
  package_request_material: requestPackageMaterial,
  package_reprocess: reprocessDocumentPackage,
});

export type PackageReviewAction = keyof typeof PACKAGE_REVIEW_ACTIONS;

export function isPackageReviewAction(value: string): value is PackageReviewAction {
  return Object.hasOwn(PACKAGE_REVIEW_ACTIONS, value);
}

export { PACKAGE_REVIEW_KIND, PACKAGE_REVIEW_TARGET_KIND, livePackage };

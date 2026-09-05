import { decryptDossierText, sha256Hex } from "@/lib/server/crypto/dossier-envelope";
import { readDocumentAssemblySuggestion } from "./document-assembly";
import { DossierError } from "./errors";
import type { DossierRow } from "./types";

export async function dossierOverview(db: D1Database, dossier: DossierRow) {
  const [subjects, counts] = await Promise.all([
    db.prepare(`SELECT id, subject_kind, relationship_key, status, version, revision,
        confirmed_at, created_at, updated_at
      FROM dossier_subjects WHERE dossier_id = ? AND status <> 'removed'
      ORDER BY CASE subject_kind WHEN 'primary' THEN 0 ELSE 1 END, created_at, id`
    ).bind(dossier.id).all<{
      id: string; subject_kind: string; relationship_key: string; status: string;
      version: number; revision: number; confirmed_at: string | null;
      created_at: string; updated_at: string;
    }>(),
    db.prepare(`SELECT
      (SELECT COUNT(*) FROM source_assets WHERE dossier_id = ? AND status <> 'deleted') AS assets,
      (SELECT COUNT(*) FROM dossier_documents WHERE dossier_id = ? AND status <> 'removed') AS documents,
      (SELECT COUNT(*) FROM dossier_observations WHERE dossier_id = ? AND verification_status <> 'superseded') AS observations,
      (SELECT COUNT(*) FROM dossier_proceedings WHERE dossier_id = ? AND status <> 'superseded') AS proceedings,
      (SELECT COUNT(*) FROM dossier_deadline_candidates WHERE dossier_id = ? AND status <> 'superseded') AS deadlines,
      (SELECT COUNT(*) FROM dossier_tasks WHERE dossier_id = ? AND task_kind <> 'support_conversation' AND status IN ('open','in_progress')) AS open_tasks,
      (SELECT COUNT(*) FROM dossier_notifications WHERE dossier_id = ? AND recipient_kind = 'account'
        AND recipient_id = ? AND read_at IS NULL) AS unread_notifications`
    ).bind(
      dossier.id, dossier.id, dossier.id, dossier.id, dossier.id, dossier.id,
      dossier.id, dossier.owner_account_id,
    ).first<{
      assets: number; documents: number; observations: number; proceedings: number;
      deadlines: number; open_tasks: number; unread_notifications: number;
    }>(),
  ]);
  return {
    dossier: {
      id: dossier.id,
      status: dossier.status,
      revision: dossier.revision,
      createdAt: dossier.created_at,
      updatedAt: dossier.updated_at,
    },
    subjects: subjects.results.map((row) => ({
      id: row.id,
      kind: row.subject_kind,
      relationshipKey: row.relationship_key,
      status: row.status,
      version: row.version,
      revision: row.revision,
      confirmedAt: row.confirmed_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
    counts: {
      assets: Number(counts?.assets ?? 0),
      documents: Number(counts?.documents ?? 0),
      observations: Number(counts?.observations ?? 0),
      proceedings: Number(counts?.proceedings ?? 0),
      deadlines: Number(counts?.deadlines ?? 0),
      openTasks: Number(counts?.open_tasks ?? 0),
      unreadNotifications: Number(counts?.unread_notifications ?? 0),
    },
  };
}

const LIST_RESOURCES = new Set([
  "upload-sessions", "assets", "pages", "assembly-suggestions", "document-packages",
  "documents", "observations", "conflicts",
  "proceedings", "timeline", "deadlines", "tasks", "drafts", "exports", "grants",
  "notifications", "activity", "privacy", "preferences",
]);

export const APPLICANT_DOSSIER_RESOURCES = Object.freeze([...LIST_RESOURCES]);

function cursorDate(cursor: string | null) {
  if (!cursor) return "9999-12-31T23:59:59.999Z";
  try {
    const decoded = atob(cursor.replace(/-/g, "+").replace(/_/g, "/"));
    if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(decoded)) throw new Error();
    return decoded;
  } catch {
    throw new DossierError("BAD_REQUEST", "The cursor is invalid.");
  }
}

function nextCursor(createdAt: string | undefined) {
  if (!createdAt) return undefined;
  return btoa(createdAt).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "string" || value.length > 32_768) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function pageRotation(manifest: Record<string, unknown>) {
  const value = manifest.rotationDegrees ?? manifest.rotation ?? 0;
  return Number.isInteger(value) && Number(value) % 90 === 0
    ? ((Number(value) % 360) + 360) % 360
    : 0;
}

export async function listDossierResource(input: {
  db: D1Database;
  dossier: DossierRow;
  resource: string;
  accountId?: string;
  cursor?: string | null;
  resourceId?: string | null;
  uploadSessionId?: string | null;
}) {
  if (!LIST_RESOURCES.has(input.resource)) {
    throw new DossierError("NOT_FOUND", "The requested dossier resource was not found.", 404);
  }
  const before = cursorDate(input.cursor ?? null);
  const resourceId = input.resourceId ?? null;
  const detailClause = (idColumn: string, createdColumn = "created_at") => resourceId
    ? `AND ${idColumn} = ?`
    : `AND ${createdColumn} < ?`;
  const detailValue = resourceId ?? before;
  const limit = resourceId ? 1 : 51;
  let items: Array<Record<string, unknown>> = [];
  if (input.resource === "preferences") {
    if (resourceId) throw new DossierError("NOT_FOUND", "The requested preference was not found.", 404);
    if (!input.accountId) throw new DossierError("FORBIDDEN", "A preference owner is required.", 403);
    const row = await input.db.prepare(`SELECT language_tag, secondary_language_tag,
        translation_mode, revision, updated_at FROM dossier_account_preferences
      WHERE account_id = ?`
    ).bind(input.accountId).first<Record<string, unknown>>();
    return {
      items: [{
        languageTag: row?.language_tag ?? "pl",
        secondaryLanguageTag: row?.secondary_language_tag ?? null,
        translationMode: row?.translation_mode ?? "side_by_side",
        revision: row?.revision ?? 1,
        updatedAt: row?.updated_at ?? null,
      }],
      nextCursor: undefined,
    };
  } else if (input.resource === "upload-sessions") {
    const rows = await input.db.prepare(`SELECT session.id, session.status,
        session.expected_file_count, session.expected_total_bytes, session.revision,
        session.expires_at, session.completed_at, session.created_at, session.updated_at,
        (SELECT COUNT(*) FROM source_assets asset
          WHERE asset.upload_session_id = session.id AND asset.status <> 'deleted') AS asset_count,
        (SELECT COUNT(*) FROM dossier_pages page
          JOIN source_assets asset ON asset.id = page.source_asset_id
          WHERE asset.upload_session_id = session.id AND page.status <> 'removed') AS page_count,
        (SELECT COUNT(*) FROM dossier_processing_jobs job
          JOIN source_assets asset ON asset.id = job.source_asset_id
          WHERE asset.upload_session_id = session.id) AS processing_total,
        (SELECT COUNT(*) FROM dossier_processing_jobs job
          JOIN source_assets asset ON asset.id = job.source_asset_id
          WHERE asset.upload_session_id = session.id
            AND job.status IN ('queued','processing','partial')) AS processing_active,
        (SELECT COUNT(*) FROM dossier_processing_jobs job
          JOIN source_assets asset ON asset.id = job.source_asset_id
          WHERE asset.upload_session_id = session.id AND job.status = 'completed') AS processing_completed,
        (SELECT COUNT(*) FROM dossier_processing_jobs job
          JOIN source_assets asset ON asset.id = job.source_asset_id
          WHERE asset.upload_session_id = session.id
            AND job.status IN ('manual_required','failed','cancelled')) AS processing_blocked
        ,(SELECT COUNT(*) FROM dossier_processing_jobs job
          JOIN source_assets asset ON asset.id = job.source_asset_id
          WHERE asset.upload_session_id = session.id
            AND job.stage IN ('isolation','render','quality','ocr','translation')) AS required_total
        ,(SELECT COUNT(*) FROM dossier_processing_jobs job
          JOIN source_assets asset ON asset.id = job.source_asset_id
          WHERE asset.upload_session_id = session.id
            AND job.stage IN ('isolation','render','quality','ocr','translation')
            AND job.status IN ('queued','processing','partial')) AS required_active
        ,(SELECT COUNT(*) FROM dossier_processing_jobs job
          JOIN source_assets asset ON asset.id = job.source_asset_id
          WHERE asset.upload_session_id = session.id
            AND job.stage IN ('isolation','render','quality','ocr','translation')
            AND job.status = 'completed') AS required_completed
        ,(SELECT COUNT(*) FROM dossier_processing_jobs job
          JOIN source_assets asset ON asset.id = job.source_asset_id
          WHERE asset.upload_session_id = session.id
            AND job.stage IN ('isolation','render','quality','ocr','translation')
            AND job.status IN ('manual_required','failed','cancelled')) AS required_blocked
      FROM dossier_upload_sessions session
      WHERE session.dossier_id = ? ${detailClause("session.id", "session.created_at")}
      ORDER BY session.created_at DESC, session.id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = rows.results.map((row) => ({
      id: row.id, status: row.status, expectedFileCount: row.expected_file_count,
      expectedTotalBytes: row.expected_total_bytes, revision: row.revision,
      expiresAt: row.expires_at, completedAt: row.completed_at,
      assetCount: row.asset_count, pageCount: row.page_count,
      processing: {
        total: row.processing_total,
        active: row.processing_active,
        completed: row.processing_completed,
        blocked: row.processing_blocked,
        requiredTotal: row.required_total,
        requiredActive: row.required_active,
        requiredCompleted: row.required_completed,
        requiredBlocked: row.required_blocked,
      },
      createdAt: row.created_at, updatedAt: row.updated_at,
    }));
  } else if (input.resource === "assets") {
    const rows = await input.db.prepare(`SELECT id, origin, declared_content_type,
        verified_content_type, size_bytes, status, revision, stored_at, verified_at, created_at, updated_at
      FROM source_assets WHERE dossier_id = ? AND status <> 'deleted' ${detailClause("id")}
      ORDER BY created_at DESC, id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = rows.results.map((row) => ({
      id: row.id, origin: row.origin, contentType: row.verified_content_type ?? row.declared_content_type,
      sizeBytes: row.size_bytes, status: row.status, revision: row.revision,
      storedAt: row.stored_at, verifiedAt: row.verified_at, createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  } else if (input.resource === "pages") {
    const uploadSessionId = input.uploadSessionId ?? null;
    if (uploadSessionId && !/^[A-Za-z0-9_-]{8,180}$/.test(uploadSessionId)) {
      throw new DossierError("BAD_REQUEST", "The upload session filter is invalid.");
    }
    const uploadFilter = uploadSessionId ? "AND asset.upload_session_id = ?" : "";
    const bindings: Array<string | number | null> = [input.dossier.id];
    if (uploadSessionId) bindings.push(uploadSessionId);
    bindings.push(detailValue, limit);
    const rows = await input.db.prepare(`SELECT page.id, page.source_asset_id,
        page.source_page_number, page.status, page.revision, page.created_at, page.updated_at,
        asset.upload_session_id, version.id AS version_id, version.version,
        version.width_px, version.height_px, version.transform_manifest_json,
        version.quality_status, version.created_at AS version_created_at
      FROM dossier_pages page
      JOIN source_assets asset ON asset.id = page.source_asset_id
      LEFT JOIN dossier_page_versions version ON version.page_id = page.id
        AND version.version = (SELECT MAX(latest.version) FROM dossier_page_versions latest
          WHERE latest.page_id = page.id)
      WHERE page.dossier_id = ? AND page.status <> 'removed' ${uploadFilter}
        ${detailClause("page.id", "page.created_at")}
      ORDER BY page.created_at DESC, page.source_page_number, page.id DESC LIMIT ?`
    ).bind(...bindings).all<Record<string, unknown>>();
    items = rows.results.map((row) => {
      const manifest = jsonObject(row.transform_manifest_json);
      const latestVersion = row.version_id ? {
        id: row.version_id,
        version: row.version,
        widthPx: row.width_px,
        heightPx: row.height_px,
        qualityStatus: row.quality_status,
        transform: manifest,
        createdAt: row.version_created_at,
      } : null;
      return {
        id: row.id,
        assetId: row.source_asset_id,
        uploadSessionId: row.upload_session_id,
        pageNumber: row.source_page_number,
        sourcePageNumber: row.source_page_number,
        status: row.status,
        revision: row.revision,
        rotation: pageRotation(manifest),
        pageVersionId: row.version_id ?? null,
        latestVersion,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });
  } else if (input.resource === "assembly-suggestions") {
    let uploadSessionId = input.uploadSessionId ?? null;
    if (!uploadSessionId && resourceId) {
      const row = await input.db.prepare(`SELECT upload_session_id
        FROM dossier_document_assembly_batches WHERE id = ? AND dossier_id = ?`
      ).bind(resourceId, input.dossier.id).first<{ upload_session_id: string }>();
      uploadSessionId = row?.upload_session_id ?? null;
    }
    if (uploadSessionId && !/^[A-Za-z0-9_-]{8,180}$/.test(uploadSessionId)) {
      throw new DossierError("BAD_REQUEST", "The upload session filter is invalid.");
    }
    const suggestion = uploadSessionId
      ? await readDocumentAssemblySuggestion({
          db: input.db,
          dossierId: input.dossier.id,
          uploadSessionId,
        })
      : null;
    items = suggestion && (!resourceId || suggestion.id === resourceId) ? [suggestion] : [];
  } else if (input.resource === "document-packages") {
    // Applicant-facing receipt and status. Internal job names, queue states and
    // failure codes are deliberately not exposed, and no page-grouping tool is
    // offered here: manual assembly belongs to the staff workspace.
    const rows = await input.db.prepare(`SELECT session.id AS upload_session_id,
        session.status AS session_status, session.completed_at, session.created_at,
        session.expected_file_count,
        (SELECT COUNT(*) FROM source_assets asset
          WHERE asset.upload_session_id = session.id AND asset.status <> 'deleted') AS file_count,
        (SELECT COUNT(*) FROM dossier_pages page
          JOIN source_assets asset ON asset.id = page.source_asset_id
          WHERE asset.upload_session_id = session.id AND page.status = 'active') AS page_count,
        package.id AS package_id, package.status AS package_status,
        package.origin AS package_origin, package.version AS package_version,
        package.document_count, package.source_page_count, package.approved_at,
        (SELECT COUNT(*) FROM dossier_information_requests request
          WHERE request.dossier_id = session.dossier_id
            AND request.status = 'open'
            AND (request.package_id IS NULL OR request.package_id = package.id)) AS open_requests
      FROM dossier_upload_sessions session
      LEFT JOIN dossier_document_packages package ON package.id = (
        SELECT candidate.id FROM dossier_document_packages candidate
        WHERE candidate.upload_session_id = session.id AND candidate.status <> 'superseded'
        ORDER BY candidate.version DESC LIMIT 1
      )
      WHERE session.dossier_id = ? ${detailClause("session.id", "session.created_at")}
      ORDER BY session.created_at DESC, session.id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = rows.results.map((row) => {
      const openRequests = Number(row.open_requests ?? 0);
      const packageStatus = row.package_status ? String(row.package_status) : null;
      const state = openRequests > 0
        ? "needs_more"
        : packageStatus === "approved"
          ? "approved"
          : packageStatus === "proposed"
            ? (row.package_origin === "manual_fallback" ? "manual_review" : "in_review")
            : row.session_status === "completed"
              ? "processing"
              : "uploading";
      return {
        id: row.upload_session_id,
        uploadSessionId: row.upload_session_id,
        state,
        fileCount: Number(row.file_count ?? 0),
        pageCount: Number(row.page_count ?? 0),
        documentCount: Number(row.document_count ?? 0),
        accountedPageCount: Number(row.source_page_count ?? 0),
        openRequestCount: openRequests,
        packageVersion: row.package_version === null || row.package_version === undefined
          ? null
          : Number(row.package_version),
        receivedAt: row.completed_at,
        approvedAt: row.approved_at,
        createdAt: row.created_at,
        updatedAt: row.completed_at ?? row.created_at,
      };
    });
  } else if (input.resource === "documents") {
    const rows = await input.db.prepare(`SELECT document.id, document.subject_id,
        document.status, document.revision, document.created_at, document.updated_at,
        version.id AS version_id, version.version, version.title_encrypted,
        version.classification_key, version.confirmation_status,
        version.normalized_pdf_key, version.normalized_pdf_sha256,
        version.created_at AS version_created_at
      FROM dossier_documents document
      JOIN dossier_document_versions version ON version.document_id = document.id
      WHERE document.dossier_id = ? AND document.status <> 'removed'
        ${detailClause("document.id", "document.created_at")}
        AND version.version = (SELECT MAX(latest.version) FROM dossier_document_versions latest
          WHERE latest.document_id = document.id)
      ORDER BY document.created_at DESC, document.id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = await Promise.all(rows.results.map(async (row) => {
      const title = await decryptDossierText(String(row.title_encrypted), {
        dossierId: input.dossier.id,
        kind: "document-title",
        id: String(row.version_id),
        version: Number(row.version),
      });
      const pages = resourceId
        ? await input.db.prepare(`SELECT page.id, page.source_page_number,
            page.revision, manifest_page.position, page_version.id AS page_version_id,
            page_version.version, page_version.width_px, page_version.height_px,
            page_version.quality_status
          FROM dossier_document_version_pages manifest_page
          JOIN dossier_page_versions page_version
            ON page_version.id = manifest_page.page_version_id
          JOIN dossier_pages page ON page.id = page_version.page_id
          WHERE manifest_page.document_version_id = ? AND page.dossier_id = ?
            AND page.status = 'active'
          ORDER BY manifest_page.position ASC`
        ).bind(row.version_id, input.dossier.id).all<Record<string, unknown>>()
        : null;
      const normalizedPdfReady = typeof row.normalized_pdf_key === "string"
        && row.normalized_pdf_key.length > 0
        && typeof row.normalized_pdf_sha256 === "string"
        && /^[0-9a-f]{64}$/.test(row.normalized_pdf_sha256);
      return {
        id: row.id, title, subjectId: row.subject_id, status: row.status, revision: row.revision,
        createdAt: row.created_at, updatedAt: row.updated_at,
        latestVersion: {
          id: row.version_id, version: row.version, title,
          classificationKey: row.classification_key,
          confirmationStatus: row.confirmation_status,
          normalizedPdfReady,
          createdAt: row.version_created_at,
        },
        ...(pages ? {
          pages: pages.results.map((page) => ({
            id: page.id,
            position: Number(page.position),
            sourcePageNumber: Number(page.source_page_number),
            revision: Number(page.revision),
            pageVersionId: page.page_version_id,
            version: Number(page.version),
            widthPx: Number(page.width_px),
            heightPx: Number(page.height_px),
            qualityStatus: page.quality_status,
          })),
        } : {}),
      };
    }));
  } else if (input.resource === "observations") {
    const rows = await input.db.prepare(`SELECT id, subject_id, observation_kind, source_type,
        confidence_bps, verification_status, supersedes_observation_id, revision,
        confirmed_at, created_at, updated_at
      FROM dossier_observations WHERE dossier_id = ? AND verification_status <> 'superseded'
        ${detailClause("id")} ORDER BY created_at DESC, id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = rows.results.map((row) => ({
      id: row.id, subjectId: row.subject_id, kind: row.observation_kind,
      sourceType: row.source_type, confidenceBps: row.confidence_bps,
      verificationStatus: row.verification_status, supersedesObservationId: row.supersedes_observation_id,
      revision: row.revision, confirmedAt: row.confirmed_at,
      createdAt: row.created_at, updatedAt: row.updated_at,
    }));
  } else if (input.resource === "conflicts") {
    const rows = await input.db.prepare(`SELECT conflict.id, conflict.conflict_kind,
        conflict.status, conflict.revision, conflict.resolved_at,
        conflict.created_at, conflict.updated_at,
        (SELECT GROUP_CONCAT(member.observation_id, ',')
          FROM dossier_conflict_members member WHERE member.conflict_id = conflict.id) AS observation_ids
      FROM dossier_conflicts conflict
      WHERE conflict.dossier_id = ? AND conflict.status <> 'superseded'
        ${detailClause("conflict.id", "conflict.created_at")}
      ORDER BY conflict.created_at DESC, conflict.id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = rows.results.map((row) => ({
      id: row.id,
      kind: row.conflict_kind,
      status: row.status,
      revision: row.revision,
      observationIds: typeof row.observation_ids === "string" && row.observation_ids
        ? row.observation_ids.split(",")
        : [],
      resolvedAt: row.resolved_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  } else if (input.resource === "proceedings") {
    const rows = await input.db.prepare(`SELECT id, proceeding_kind, status, risk_level,
        revision, created_at, updated_at FROM dossier_proceedings
      WHERE dossier_id = ? AND status <> 'superseded' ${detailClause("id")}
      ORDER BY created_at DESC, id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = rows.results.map((row) => ({
      id: row.id, kind: row.proceeding_kind, status: row.status, riskLevel: row.risk_level,
      revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
    }));
  } else if (input.resource === "timeline") {
    const rows = await input.db.prepare(`SELECT id, proceeding_id, event_kind, occurred_on,
        date_precision, description_encrypted, status, revision, created_at, updated_at
      FROM dossier_timeline_events WHERE dossier_id = ? AND status <> 'superseded'
        ${detailClause("id")} ORDER BY created_at DESC, id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = await Promise.all(rows.results.map(async (row) => ({
      id: row.id,
      proceedingId: row.proceeding_id,
      kind: row.event_kind,
      occurredOn: row.occurred_on,
      datePrecision: row.date_precision,
      description: await decryptDossierText(String(row.description_encrypted), {
        dossierId: input.dossier.id,
        kind: "timeline-description",
        id: String(row.id),
        version: 1,
      }),
      status: row.status,
      revision: row.revision,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })));
  } else if (input.resource === "deadlines") {
    const rows = await input.db.prepare(`SELECT candidate.id, candidate.proceeding_id,
        candidate.trigger_event_id, candidate.rule_version_id, candidate.proposed_due_on,
        candidate.uncertainty_key, candidate.status, candidate.required_review_level,
        candidate.revision, candidate.created_at, candidate.updated_at,
        confirmation.id AS confirmation_id, confirmation.confirmed_due_on,
        confirmation.rule_version_id AS confirmed_rule_version_id, confirmation.created_at AS confirmed_at
      FROM dossier_deadline_candidates candidate
      LEFT JOIN dossier_deadline_confirmations confirmation
        ON confirmation.candidate_id = candidate.id AND confirmation.status = 'active'
      WHERE candidate.dossier_id = ? AND candidate.status <> 'superseded'
        ${detailClause("candidate.id", "candidate.created_at")}
      ORDER BY candidate.created_at DESC, candidate.id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = rows.results.map((row) => ({
      id: row.id, proceedingId: row.proceeding_id, triggerEventId: row.trigger_event_id,
      ruleVersionId: row.rule_version_id, proposedDueOn: row.proposed_due_on,
      uncertaintyKey: row.uncertainty_key, status: row.status,
      requiredReviewLevel: row.required_review_level, revision: row.revision,
      confirmation: row.confirmation_id ? {
        id: row.confirmation_id, dueOn: row.confirmed_due_on,
        ruleVersionId: row.confirmed_rule_version_id, confirmedAt: row.confirmed_at,
      } : null,
      createdAt: row.created_at, updatedAt: row.updated_at,
    }));
  } else if (input.resource === "tasks") {
    const rows = await input.db.prepare(`SELECT id, task_kind, title_encrypted,
        assignee_kind, assignee_id, status, priority, due_at, revision,
        completed_at, created_at, updated_at
      FROM dossier_tasks WHERE dossier_id = ? AND task_kind <> 'support_conversation' ${detailClause("id")}
      ORDER BY created_at DESC, id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = await Promise.all(rows.results.map(async (row) => ({
      id: row.id, kind: row.task_kind,
      title: await decryptDossierText(String(row.title_encrypted), {
        dossierId: input.dossier.id, kind: "task-title", id: String(row.id), version: 1,
      }),
      assigneeKind: row.assignee_kind, assigneeId: row.assignee_id,
      status: row.status, priority: row.priority, dueAt: row.due_at,
      revision: row.revision, completedAt: row.completed_at,
      createdAt: row.created_at, updatedAt: row.updated_at,
    })));
  } else if (input.resource === "drafts") {
    const rows = await input.db.prepare(`SELECT draft.id, draft.proceeding_id, draft.draft_kind,
        draft.status, draft.revision, draft.created_at, draft.updated_at,
        version.id AS version_id, version.version, version.language_tag,
        version.body_encrypted, version.body_sha256, version.generator_release,
        version.source_manifest_sha256, version.created_at AS version_created_at,
        output.title_encrypted, output.title_sha256, output.body_schema_version,
        job.id AS generation_job_id, job.stage AS generation_stage,
        job.status AS generation_status, job.failure_code AS generation_failure_code,
        job.revision AS generation_revision
      FROM dossier_drafts draft LEFT JOIN dossier_draft_versions version
        ON version.draft_id = draft.id AND version.version = (
          SELECT MAX(latest.version) FROM dossier_draft_versions latest WHERE latest.draft_id = draft.id)
      LEFT JOIN dossier_grounded_draft_outputs output ON output.draft_version_id = version.id
      LEFT JOIN dossier_grounded_draft_jobs job ON job.draft_id = draft.id
        AND job.requested_version = COALESCE(version.version, 1)
      WHERE draft.dossier_id = ? AND draft.status <> 'withdrawn'
        ${detailClause("draft.id", "draft.created_at")}
      ORDER BY draft.created_at DESC, draft.id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = await Promise.all(rows.results.map(async (row) => {
      const version = Number(row.version ?? 0);
      const title = row.title_encrypted
        ? await decryptDossierText(String(row.title_encrypted), {
            dossierId: input.dossier.id,
            kind: "draft-title",
            id: String(row.version_id),
            version,
          })
        : null;
      const body = resourceId && row.body_encrypted
        ? await decryptDossierText(String(row.body_encrypted), {
            dossierId: input.dossier.id,
            kind: "draft-body",
            id: String(row.version_id),
            version,
          })
        : null;
      if ((title && await sha256Hex(title) !== row.title_sha256)
        || (body && await sha256Hex(body) !== row.body_sha256)) {
        throw new DossierError(
          "INTEGRITY_CHECK_FAILED",
          "The grounded draft did not pass its integrity check.",
          503,
        );
      }
      let citations: Array<Record<string, unknown>> | null = null;
      if (resourceId && row.version_id) {
        const [human, grounded] = await Promise.all([
          input.db.prepare(`SELECT citation.citation_key, citation.position,
              citation.observation_id, citation.source_anchor_id,
              observation.observation_kind, anchor.excerpt_encrypted
            FROM dossier_draft_citations citation
            JOIN dossier_observations observation ON observation.id = citation.observation_id
              AND observation.dossier_id = ?
            JOIN dossier_source_anchors anchor ON anchor.id = citation.source_anchor_id
              AND anchor.dossier_id = observation.dossier_id
            WHERE citation.draft_version_id = ? ORDER BY citation.position`
          ).bind(input.dossier.id, row.version_id).all<Record<string, unknown>>(),
          input.db.prepare(`SELECT citation.citation_key, citation.position,
              citation.source_kind, citation.observation_id, citation.source_anchor_id,
              citation.legal_rule_version_id, citation.source_text_start,
              citation.source_text_end, observation.observation_kind,
              anchor.excerpt_encrypted, legal.rule_key, legal.rule_version,
              legal.source_title, legal.canonical_url, legal.checked_at,
              legal.effective_from, legal.effective_until
            FROM dossier_grounded_draft_citations citation
            JOIN dossier_grounded_draft_outputs output
              ON output.draft_version_id = citation.draft_version_id
            LEFT JOIN dossier_observations observation ON observation.id = citation.observation_id
              AND observation.dossier_id = ?
            LEFT JOIN dossier_source_anchors anchor ON anchor.id = citation.source_anchor_id
              AND anchor.dossier_id = ?
            LEFT JOIN dossier_grounded_draft_legal_sources legal
              ON legal.job_id = output.job_id
             AND legal.legal_rule_version_id = citation.legal_rule_version_id
            WHERE citation.draft_version_id = ? ORDER BY citation.position`
          ).bind(input.dossier.id, input.dossier.id, row.version_id).all<Record<string, unknown>>(),
        ]);
        const humanCitations = await Promise.all(human.results.map(async (citation) => ({
          key: citation.citation_key,
          position: Number(citation.position),
          sourceKind: "observation",
          observationId: citation.observation_id,
          sourceAnchorId: citation.source_anchor_id,
          observationKind: citation.observation_kind,
          excerpt: await decryptDossierText(String(citation.excerpt_encrypted), {
            dossierId: input.dossier.id,
            kind: "source-excerpt",
            id: String(citation.source_anchor_id),
            version: 1,
          }),
          legalRule: null,
        })));
        const groundedCitations = await Promise.all(grounded.results.map(async (citation) => ({
          key: citation.citation_key,
          position: Number(citation.position),
          sourceKind: citation.source_kind,
          observationId: citation.observation_id,
          sourceAnchorId: citation.source_anchor_id,
          observationKind: citation.observation_kind,
          excerpt: citation.excerpt_encrypted
            ? await decryptDossierText(String(citation.excerpt_encrypted), {
                dossierId: input.dossier.id,
                kind: "source-excerpt",
                id: String(citation.source_anchor_id),
                version: 1,
              })
            : null,
          sourceTextStart: Number(citation.source_text_start),
          sourceTextEnd: Number(citation.source_text_end),
          legalRule: citation.legal_rule_version_id ? {
            id: citation.legal_rule_version_id,
            key: citation.rule_key,
            version: Number(citation.rule_version),
            title: citation.source_title,
            url: citation.canonical_url,
            checkedAt: citation.checked_at,
            effectiveFrom: citation.effective_from,
            effectiveUntil: citation.effective_until,
          } : null,
        })));
        citations = [...humanCitations, ...groundedCitations]
          .sort((left, right) => Number(left.position) - Number(right.position));
      }
      return {
        id: row.id,
        ...(title ? { title } : {}),
        proceedingId: row.proceeding_id,
        kind: row.draft_kind,
        status: row.status,
        revision: row.revision,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        generation: row.generation_job_id ? {
          jobId: row.generation_job_id,
          stage: row.generation_stage,
          status: row.generation_status,
          failureCode: row.generation_failure_code,
          revision: row.generation_revision,
        } : null,
        latestVersion: row.version_id ? {
          id: row.version_id,
          version,
          languageTag: row.language_tag,
          ...(resourceId ? { body } : {}),
          bodySha256: row.body_sha256,
          generatorRelease: row.generator_release,
          sourceManifestSha256: row.source_manifest_sha256,
          bodySchemaVersion: row.body_schema_version,
          ...(citations ? { citations } : {}),
          createdAt: row.version_created_at,
        } : null,
      };
    }));
  } else if (input.resource === "exports") {
    const rows = await input.db.prepare(`SELECT id, export_kind, status, revision, expires_at,
        failure_code, created_at, updated_at, completed_at FROM dossier_exports
      WHERE dossier_id = ? ${detailClause("id")} ORDER BY created_at DESC, id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = rows.results.map((row) => ({
      id: row.id, kind: row.export_kind, status: row.status, revision: row.revision,
      expiresAt: row.expires_at, failureCode: row.failure_code,
      createdAt: row.created_at, updatedAt: row.updated_at, completedAt: row.completed_at,
    }));
  } else if (input.resource === "grants") {
    const rows = await input.db.prepare(`SELECT id, grantee_kind, grantee_id, purpose_key,
        status, revision, valid_from, valid_until, revoked_at, created_at, updated_at
      FROM dossier_grants WHERE dossier_id = ? ${detailClause("id")}
      ORDER BY created_at DESC, id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = rows.results.map((row) => ({
      id: row.id, granteeKind: row.grantee_kind, granteeId: row.grantee_id,
      purposeKey: row.purpose_key, status: row.status, revision: row.revision,
      validFrom: row.valid_from, validUntil: row.valid_until, revokedAt: row.revoked_at,
      createdAt: row.created_at, updatedAt: row.updated_at,
    }));
  } else if (input.resource === "activity") {
    const rows = await input.db.prepare(`SELECT id, actor_kind, capability, purpose_key,
        action, target_kind, target_id, target_version, outcome, request_id, created_at
      FROM dossier_audit_events WHERE dossier_id = ? ${detailClause("id")}
      ORDER BY created_at DESC, id DESC LIMIT ?`
    ).bind(input.dossier.id, detailValue, limit).all<Record<string, unknown>>();
    items = rows.results.map((row) => ({
      id: row.id,
      kind: row.action,
      actorKind: row.actor_kind,
      capability: row.capability,
      purposeKey: row.purpose_key,
      targetKind: row.target_kind,
      targetId: row.target_id,
      targetVersion: row.target_version,
      status: row.outcome,
      requestId: row.request_id,
      createdAt: row.created_at,
    }));
  } else if (input.resource === "privacy") {
    if (!input.accountId) throw new DossierError("FORBIDDEN", "A privacy request owner is required.", 403);
    const [requests, deletions] = await Promise.all([
      input.db.prepare(`SELECT id, request_kind, status, revision, due_at,
          outcome_export_id, created_at, updated_at, completed_at
        FROM dossier_privacy_requests WHERE dossier_id = ? AND account_id = ?
          ${detailClause("id")} ORDER BY created_at DESC, id DESC LIMIT ?`
      ).bind(input.dossier.id, input.accountId, detailValue, limit).all<Record<string, unknown>>(),
      input.db.prepare(`SELECT id, status, revision, verification_method, failure_code,
          requested_at AS created_at, updated_at, verified_at, approved_at, completed_at
        FROM dossier_deletion_requests WHERE dossier_id = ? AND requested_by_account_id = ?
          ${resourceId ? "AND id = ?" : "AND requested_at < ?"}
        ORDER BY requested_at DESC, id DESC LIMIT ?`
      ).bind(input.dossier.id, input.accountId, detailValue, limit).all<Record<string, unknown>>(),
    ]);
    items = [
      ...requests.results.map((row) => ({
        id: row.id,
        type: "privacy_request",
        kind: row.request_kind,
        status: row.status,
        revision: row.revision,
        dueAt: row.due_at,
        outcomeExportId: row.outcome_export_id,
        completedAt: row.completed_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
      ...deletions.results.map((row) => ({
        id: row.id,
        type: "deletion_request",
        kind: "deletion",
        status: row.status,
        revision: row.revision,
        verificationMethod: row.verification_method,
        failureCode: row.failure_code,
        verifiedAt: row.verified_at,
        approvedAt: row.approved_at,
        completedAt: row.completed_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    ].sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt))).slice(0, limit);
  } else {
    if (!input.accountId) throw new DossierError("FORBIDDEN", "A notification recipient is required.", 403);
    const rows = await input.db.prepare(`SELECT id, notification_kind, resource_kind,
        resource_id, payload_json, delivery_status, read_at, created_at
      FROM dossier_notifications WHERE dossier_id = ? AND recipient_kind = 'account'
        AND recipient_id = ? ${detailClause("id")} ORDER BY created_at DESC, id DESC LIMIT ?`
    ).bind(input.dossier.id, input.accountId, detailValue, limit).all<Record<string, unknown>>();
    items = rows.results.map((row) => ({
      id: row.id, kind: row.notification_kind, resourceKind: row.resource_kind,
      resourceId: row.resource_id, payload: JSON.parse(String(row.payload_json)),
      deliveryStatus: row.delivery_status, readAt: row.read_at, createdAt: row.created_at,
    }));
  }
  const hasMore = items.length === limit;
  const visible = hasMore ? items.slice(0, 50) : items;
  const last = visible.at(-1);
  return {
    items: visible,
    nextCursor: !resourceId && hasMore ? nextCursor(String(last?.createdAt ?? "")) : undefined,
  };
}

export async function getDossierResource(input: {
  db: D1Database;
  dossier: DossierRow;
  resource: string;
  resourceId: string;
  accountId?: string;
}) {
  const result = await listDossierResource({
    ...input,
    cursor: null,
    resourceId: input.resourceId,
  });
  const item = result.items[0];
  if (!item) {
    throw new DossierError("NOT_FOUND", "The requested dossier item was not found.", 404);
  }
  return item;
}

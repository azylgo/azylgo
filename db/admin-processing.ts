import type { AdminFailureCode, AdminSourceKind } from "../app/content/admin-pl";
import type { PortalUser } from "../lib/portal-auth";
import { requireAdminRequestHost } from "../lib/admin-host";
import { requireSystemAdmin } from "./admin-access";
import { ensureIntakeProcessingSchema } from "./intake-processing-bootstrap";
import { portalDb } from "./portal";

export type AdminManualProcessingItem = {
  id: string;
  sourceKind: AdminSourceKind;
  failureCode: AdminFailureCode;
  contentType: string;
  sizeBytes: number;
  runCount: number;
  pageCount: number;
  incompletePageCount: number;
  lowConfidencePageCount: number;
  minimumConfidenceBps: number | null;
  maximumConfidenceBps: number | null;
  createdAt: string;
  updatedAt: string;
};

type ManualProcessingRow = {
  id: string;
  source_kind: AdminSourceKind;
  failure_code: AdminFailureCode;
  source_content_type: string;
  source_size_bytes: number;
  run_count: number;
  page_count: number;
  incomplete_page_count: number;
  low_confidence_page_count: number;
  minimum_confidence_bps: number | null;
  maximum_confidence_bps: number | null;
  created_at: string;
  updated_at: string;
};

const SAFE_MANUAL_JOB_SELECT = `
  SELECT
    j.id,
    j.source_kind,
    j.failure_code,
    j.source_content_type,
    j.source_size_bytes,
    j.run_count,
    COUNT(p.id) AS page_count,
    COALESCE(SUM(CASE WHEN p.status IN ('EMPTY','FAILED') THEN 1 ELSE 0 END), 0) AS incomplete_page_count,
    COALESCE(SUM(CASE WHEN p.confidence_bps IS NOT NULL AND p.confidence_bps < 7000 THEN 1 ELSE 0 END), 0) AS low_confidence_page_count,
    MIN(p.confidence_bps) AS minimum_confidence_bps,
    MAX(p.confidence_bps) AS maximum_confidence_bps,
    j.created_at,
    j.updated_at
  FROM processing_jobs j
  LEFT JOIN document_pages p ON p.job_id = j.id AND p.run_id = j.current_run_id
`;

const SAFE_MANUAL_JOB_GROUP = `
  GROUP BY j.id, j.source_kind, j.failure_code, j.source_content_type,
    j.source_size_bytes, j.run_count, j.created_at, j.updated_at
`;

function mapManualProcessingRow(row: ManualProcessingRow): AdminManualProcessingItem {
  return {
    id: row.id,
    sourceKind: row.source_kind,
    failureCode: row.failure_code,
    contentType: row.source_content_type,
    sizeBytes: Number(row.source_size_bytes),
    runCount: Number(row.run_count),
    pageCount: Number(row.page_count),
    incompletePageCount: Number(row.incomplete_page_count),
    lowConfidencePageCount: Number(row.low_confidence_page_count),
    minimumConfidenceBps: row.minimum_confidence_bps === null ? null : Number(row.minimum_confidence_bps),
    maximumConfidenceBps: row.maximum_confidence_bps === null ? null : Number(row.maximum_confidence_bps),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listAdminManualProcessingQueue(
  user: PortalUser,
  limit = 50,
): Promise<AdminManualProcessingItem[]> {
  await requireAdminRequestHost();
  await requireSystemAdmin(user);
  await ensureIntakeProcessingSchema();
  const rows = await portalDb().prepare(
    `${SAFE_MANUAL_JOB_SELECT}
     WHERE j.status = 'MANUAL_REQUIRED'
     ${SAFE_MANUAL_JOB_GROUP}
     ORDER BY j.created_at ASC, j.id ASC
     LIMIT ?`,
  ).bind(Math.max(1, Math.min(limit, 50))).all<ManualProcessingRow>();
  return rows.results.map(mapManualProcessingRow);
}

export async function getAdminManualProcessingItem(
  user: PortalUser,
  jobId: string,
): Promise<AdminManualProcessingItem | null> {
  await requireAdminRequestHost();
  await requireSystemAdmin(user);
  if (!/^[A-Za-z0-9_-]{8,96}$/.test(jobId)) return null;
  await ensureIntakeProcessingSchema();
  const row = await portalDb().prepare(
    `${SAFE_MANUAL_JOB_SELECT}
     WHERE j.status = 'MANUAL_REQUIRED' AND j.id = ?
     ${SAFE_MANUAL_JOB_GROUP}
     LIMIT 1`,
  ).bind(jobId).first<ManualProcessingRow>();
  return row ? mapManualProcessingRow(row) : null;
}

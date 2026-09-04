ALTER TABLE dossier_exports ADD COLUMN target_resource_kind TEXT
  CHECK (target_resource_kind IS NULL OR target_resource_kind IN ('document','draft'));
--> statement-breakpoint
ALTER TABLE dossier_exports ADD COLUMN target_resource_id TEXT;
--> statement-breakpoint
ALTER TABLE dossier_exports ADD COLUMN requested_source_revision INTEGER NOT NULL DEFAULT 1
  CHECK (requested_source_revision >= 1);
--> statement-breakpoint
ALTER TABLE dossier_exports ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0
  CHECK (attempt_count >= 0);
--> statement-breakpoint
ALTER TABLE dossier_exports ADD COLUMN lease_owner TEXT;
--> statement-breakpoint
ALTER TABLE dossier_exports ADD COLUMN lease_expires_at TEXT;
--> statement-breakpoint
ALTER TABLE dossier_exports ADD COLUMN next_attempt_at TEXT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_export_claim_idx
  ON dossier_exports(status, next_attempt_at, lease_expires_at, created_at);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_export_target_insert_guard
BEFORE INSERT ON dossier_exports
WHEN (
  (NEW.export_kind IN ('case_bundle','data_portability')
    AND (NEW.target_resource_kind IS NOT NULL OR NEW.target_resource_id IS NOT NULL))
  OR (NEW.export_kind = 'document_pdf' AND (
    NEW.target_resource_kind <> 'document' OR NEW.target_resource_id IS NULL
    OR NOT EXISTS (SELECT 1 FROM dossier_documents
      WHERE id = NEW.target_resource_id AND dossier_id = NEW.dossier_id AND status <> 'removed')
  ))
  OR (NEW.export_kind = 'draft_pdf' AND (
    NEW.target_resource_kind <> 'draft' OR NEW.target_resource_id IS NULL
    OR NOT EXISTS (SELECT 1 FROM dossier_drafts
      WHERE id = NEW.target_resource_id AND dossier_id = NEW.dossier_id AND status <> 'withdrawn')
  ))
)
BEGIN SELECT RAISE(ABORT, 'export_target_invalid'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_export_target_immutable
BEFORE UPDATE OF dossier_id, export_kind, target_resource_kind, target_resource_id,
  requested_by_kind, requested_by_id, requested_source_revision, created_at ON dossier_exports
BEGIN SELECT RAISE(ABORT, 'export_request_immutable'); END;
--> statement-breakpoint
ALTER TABLE staff_identities ADD COLUMN revision INTEGER NOT NULL DEFAULT 1
  CHECK (revision >= 1);
--> statement-breakpoint
ALTER TABLE staff_capability_assignments ADD COLUMN revision INTEGER NOT NULL DEFAULT 1
  CHECK (revision >= 1);
--> statement-breakpoint
ALTER TABLE dossier_professional_organizations ADD COLUMN revision INTEGER NOT NULL DEFAULT 1
  CHECK (revision >= 1);
--> statement-breakpoint
ALTER TABLE dossier_jit_access ADD COLUMN revision INTEGER NOT NULL DEFAULT 1
  CHECK (revision >= 1);
--> statement-breakpoint
ALTER TABLE four_eye_actions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1
  CHECK (revision >= 1);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS four_eye_action_payloads (
  action_id TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL CHECK (length(payload_sha256) = 64),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (action_id) REFERENCES four_eye_actions(id)
);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS four_eye_action_payload_no_update
BEFORE UPDATE ON four_eye_action_payloads BEGIN SELECT RAISE(ABORT, 'four_eye_payload_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS four_eye_action_payload_no_delete
BEFORE DELETE ON four_eye_action_payloads BEGIN SELECT RAISE(ABORT, 'four_eye_payload_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS four_eye_action_identity_immutable
BEFORE UPDATE OF action_kind, target_kind, target_id, requested_by_staff_id,
  request_hash, expires_at, created_at ON four_eye_actions
BEGIN SELECT RAISE(ABORT, 'four_eye_action_identity_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS four_eye_approval_only_pending
BEFORE INSERT ON four_eye_approvals
WHEN NOT EXISTS (SELECT 1 FROM four_eye_actions
  WHERE id = NEW.action_id AND status = 'pending' AND expires_at > CURRENT_TIMESTAMP)
BEGIN SELECT RAISE(ABORT, 'four_eye_action_not_pending'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS four_eye_approval_threshold
BEFORE UPDATE OF status ON four_eye_actions
WHEN NEW.status IN ('approved','executed') AND (
  (NEW.action_kind = 'dossier.delete' AND (
    SELECT COUNT(DISTINCT approved_by_staff_id) FROM four_eye_approvals
    WHERE action_id = NEW.id AND decision = 'approved'
  ) < 2)
  OR (NEW.action_kind <> 'dossier.delete' AND (
    SELECT COUNT(DISTINCT approved_by_staff_id) FROM four_eye_approvals
    WHERE action_id = NEW.id AND decision = 'approved'
  ) < 1)
)
BEGIN SELECT RAISE(ABORT, 'four_eye_approval_threshold_not_met'); END;
--> statement-breakpoint
ALTER TABLE dossier_deletion_requests ADD COLUMN identity_verified_by_staff_id TEXT
  REFERENCES staff_identities(id);
--> statement-breakpoint
ALTER TABLE dossier_deletion_requests ADD COLUMN approval_action_id TEXT
  REFERENCES four_eye_actions(id);
--> statement-breakpoint
ALTER TABLE dossier_deletion_requests ADD COLUMN execution_started_by_staff_id TEXT
  REFERENCES staff_identities(id);
--> statement-breakpoint
ALTER TABLE dossier_deletion_items ADD COLUMN lease_owner TEXT;
--> statement-breakpoint
ALTER TABLE dossier_deletion_items ADD COLUMN lease_expires_at TEXT;
--> statement-breakpoint
ALTER TABLE dossier_deletion_items ADD COLUMN next_attempt_at TEXT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_deletion_item_claim_idx
  ON dossier_deletion_items(status, next_attempt_at, lease_expires_at, created_at);
--> statement-breakpoint
ALTER TABLE ai_model_releases ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);
--> statement-breakpoint
ALTER TABLE ai_model_releases ADD COLUMN release_sha256 TEXT
  CHECK (release_sha256 IS NULL OR length(release_sha256) = 64);
--> statement-breakpoint
ALTER TABLE ai_prompt_releases ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);
--> statement-breakpoint
ALTER TABLE extraction_schema_releases ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);
--> statement-breakpoint
ALTER TABLE legal_rule_versions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);
--> statement-breakpoint
ALTER TABLE localization_releases ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);
--> statement-breakpoint
ALTER TABLE dossier_retention_policies ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);
--> statement-breakpoint
ALTER TABLE dossier_retention_policies ADD COLUMN policy_sha256 TEXT
  CHECK (policy_sha256 IS NULL OR length(policy_sha256) = 64);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dossier_notification_delivery_jobs (
  id TEXT PRIMARY KEY,
  notification_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  template_key TEXT NOT NULL CHECK (template_key IN (
    'case_update','action_required','export_ready','security_notice'
  )),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','sending','sent','manual_required','cancelled')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  lease_owner TEXT,
  lease_expires_at TEXT,
  next_attempt_at TEXT,
  failure_code TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TEXT,
  FOREIGN KEY (notification_id) REFERENCES dossier_notifications(id),
  FOREIGN KEY (account_id) REFERENCES accounts(id),
  UNIQUE (notification_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_notification_delivery_claim_idx
  ON dossier_notification_delivery_jobs(status, next_attempt_at, lease_expires_at, created_at);
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_document_versions_no_update;
--> statement-breakpoint
CREATE TRIGGER dossier_document_versions_no_update
BEFORE UPDATE ON dossier_document_versions
WHEN NOT (
  OLD.normalized_pdf_key IS NULL
  AND OLD.normalized_pdf_sha256 IS NULL
  AND NEW.normalized_pdf_key IS NOT NULL
  AND NEW.normalized_pdf_sha256 IS NOT NULL
  AND NEW.id IS OLD.id
  AND NEW.document_id IS OLD.document_id
  AND NEW.version IS OLD.version
  AND NEW.parent_version_id IS OLD.parent_version_id
  AND NEW.title_encrypted IS OLD.title_encrypted
  AND NEW.classification_key IS OLD.classification_key
  AND NEW.manifest_json IS OLD.manifest_json
  AND NEW.manifest_sha256 IS OLD.manifest_sha256
  AND NEW.confirmation_status IS OLD.confirmation_status
  AND NEW.confirmed_by_account_id IS OLD.confirmed_by_account_id
  AND NEW.confirmed_at IS OLD.confirmed_at
  AND NEW.created_by_account_id IS OLD.created_by_account_id
  AND NEW.created_at IS OLD.created_at
)
BEGIN SELECT RAISE(ABORT, 'document_version_immutable'); END;
--> statement-breakpoint
ALTER TABLE dossier_deletion_requests ADD COLUMN execution_status TEXT NOT NULL DEFAULT 'queued'
  CHECK (execution_status IN ('queued','processing','manual_required','complete'));
--> statement-breakpoint
ALTER TABLE dossier_deletion_requests ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0
  CHECK (attempt_count >= 0);
--> statement-breakpoint
ALTER TABLE dossier_deletion_requests ADD COLUMN lease_owner TEXT;
--> statement-breakpoint
ALTER TABLE dossier_deletion_requests ADD COLUMN lease_expires_at TEXT;
--> statement-breakpoint
ALTER TABLE dossier_deletion_requests ADD COLUMN next_attempt_at TEXT;
--> statement-breakpoint
ALTER TABLE dossier_deletion_items ADD COLUMN multipart_upload_id TEXT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_deletion_request_claim_idx
  ON dossier_deletion_requests(status, execution_status, next_attempt_at, lease_expires_at, requested_at);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS four_eye_deletion_execution_guard
BEFORE UPDATE OF status ON four_eye_actions
WHEN NEW.status = 'executed' AND NEW.action_kind = 'dossier.delete' AND NOT EXISTS (
  SELECT 1
  FROM dossier_deletion_requests request
  JOIN four_eye_action_payloads payload ON payload.action_id = NEW.id
  JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.id = NEW.target_id
    AND request.approval_action_id = NEW.id
    AND request.status = 'executing'
    AND request.execution_status = 'queued'
    AND request.revision = CAST(json_extract(payload.payload_json, '$.expectedTargetRevision') AS INTEGER) + 1
    AND dossier.status = 'deletion_pending'
    AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = request.dossier_id AND hold.status = 'active')
)
BEGIN SELECT RAISE(ABORT, 'deletion_execution_target_invalid'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS source_assets_no_delete;
--> statement-breakpoint
CREATE TRIGGER source_assets_no_delete BEFORE DELETE ON source_assets
WHEN NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request
  JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.dossier_id = OLD.dossier_id AND request.status = 'executing'
    AND request.execution_status = 'processing' AND request.lease_owner IS NOT NULL
    AND request.lease_expires_at > CURRENT_TIMESTAMP AND dossier.status = 'deletion_pending'
    AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold WHERE hold.dossier_id = OLD.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'source_asset_tombstone_required'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_page_versions_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_page_versions_no_delete BEFORE DELETE ON dossier_page_versions
WHEN NOT EXISTS (SELECT 1 FROM dossier_pages page JOIN dossier_deletion_requests request ON request.dossier_id = page.dossier_id
  JOIN dossiers dossier ON dossier.id = page.dossier_id WHERE page.id = OLD.page_id
    AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = page.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'page_version_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_document_versions_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_document_versions_no_delete BEFORE DELETE ON dossier_document_versions
WHEN NOT EXISTS (SELECT 1 FROM dossier_documents document JOIN dossier_deletion_requests request ON request.dossier_id = document.dossier_id
  JOIN dossiers dossier ON dossier.id = document.dossier_id WHERE document.id = OLD.document_id
    AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = document.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'document_version_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_document_version_pages_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_document_version_pages_no_delete BEFORE DELETE ON dossier_document_version_pages
WHEN NOT EXISTS (SELECT 1 FROM dossier_document_versions version
  JOIN dossier_documents document ON document.id = version.document_id
  JOIN dossier_deletion_requests request ON request.dossier_id = document.dossier_id
  JOIN dossiers dossier ON dossier.id = document.dossier_id WHERE version.id = OLD.document_version_id
    AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = document.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'document_version_pages_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_processing_artifacts_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_processing_artifacts_no_delete BEFORE DELETE ON dossier_processing_artifacts
WHEN NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.dossier_id = OLD.dossier_id AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = OLD.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'processing_artifact_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_ocr_artifacts_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_ocr_artifacts_no_delete BEFORE DELETE ON dossier_ocr_artifacts
WHEN NOT EXISTS (SELECT 1 FROM dossier_processing_artifacts artifact
  JOIN dossier_deletion_requests request ON request.dossier_id = artifact.dossier_id
  JOIN dossiers dossier ON dossier.id = artifact.dossier_id WHERE artifact.id = OLD.processing_artifact_id
    AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = artifact.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'ocr_artifact_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_translation_artifacts_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_translation_artifacts_no_delete BEFORE DELETE ON dossier_translation_artifacts
WHEN NOT EXISTS (SELECT 1 FROM dossier_ocr_artifacts ocr
  JOIN dossier_processing_artifacts artifact ON artifact.id = ocr.processing_artifact_id
  JOIN dossier_deletion_requests request ON request.dossier_id = artifact.dossier_id
  JOIN dossiers dossier ON dossier.id = artifact.dossier_id WHERE ocr.id = OLD.source_ocr_artifact_id
    AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = artifact.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'translation_artifact_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_extraction_runs_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_extraction_runs_no_delete BEFORE DELETE ON dossier_extraction_runs
WHEN NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.dossier_id = OLD.dossier_id AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = OLD.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'extraction_run_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_extraction_candidates_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_extraction_candidates_no_delete BEFORE DELETE ON dossier_extraction_candidates
WHEN NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.dossier_id = OLD.dossier_id AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = OLD.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'extraction_candidate_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_source_anchors_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_source_anchors_no_delete BEFORE DELETE ON dossier_source_anchors
WHEN NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.dossier_id = OLD.dossier_id AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = OLD.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'source_anchor_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_proceeding_versions_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_proceeding_versions_no_delete BEFORE DELETE ON dossier_proceeding_versions
WHEN NOT EXISTS (SELECT 1 FROM dossier_proceedings proceeding
  JOIN dossier_deletion_requests request ON request.dossier_id = proceeding.dossier_id
  JOIN dossiers dossier ON dossier.id = proceeding.dossier_id WHERE proceeding.id = OLD.proceeding_id
    AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = proceeding.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'proceeding_version_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_deadline_confirmations_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_deadline_confirmations_no_delete BEFORE DELETE ON dossier_deadline_confirmations
WHEN NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.dossier_id = OLD.dossier_id AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = OLD.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'deadline_confirmation_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_review_decisions_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_review_decisions_no_delete BEFORE DELETE ON dossier_review_decisions
WHEN NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.dossier_id = OLD.dossier_id AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = OLD.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'review_decision_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_draft_versions_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_draft_versions_no_delete BEFORE DELETE ON dossier_draft_versions
WHEN NOT EXISTS (SELECT 1 FROM dossier_drafts draft JOIN dossier_deletion_requests request ON request.dossier_id = draft.dossier_id
  JOIN dossiers dossier ON dossier.id = draft.dossier_id WHERE draft.id = OLD.draft_id
    AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = draft.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'draft_version_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_draft_citations_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_draft_citations_no_delete BEFORE DELETE ON dossier_draft_citations
WHEN NOT EXISTS (SELECT 1 FROM dossier_draft_versions version JOIN dossier_drafts draft ON draft.id = version.draft_id
  JOIN dossier_deletion_requests request ON request.dossier_id = draft.dossier_id
  JOIN dossiers dossier ON dossier.id = draft.dossier_id WHERE version.id = OLD.draft_version_id
    AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = draft.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'draft_citation_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_export_manifests_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_export_manifests_no_delete BEFORE DELETE ON dossier_export_manifests
WHEN NOT EXISTS (SELECT 1 FROM dossier_exports export JOIN dossier_deletion_requests request ON request.dossier_id = export.dossier_id
  JOIN dossiers dossier ON dossier.id = export.dossier_id WHERE export.id = OLD.export_id
    AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = export.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'export_manifest_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_export_files_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_export_files_no_delete BEFORE DELETE ON dossier_export_files
WHEN NOT EXISTS (SELECT 1 FROM dossier_exports export JOIN dossier_deletion_requests request ON request.dossier_id = export.dossier_id
  JOIN dossiers dossier ON dossier.id = export.dossier_id WHERE export.id = OLD.export_id
    AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = export.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'export_file_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_artifact_manifests_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_artifact_manifests_no_delete BEFORE DELETE ON dossier_artifact_manifests
WHEN NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.dossier_id = OLD.dossier_id AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = OLD.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'artifact_manifest_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_extraction_unknowns_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_extraction_unknowns_no_delete BEFORE DELETE ON dossier_extraction_unknowns
WHEN NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.dossier_id = OLD.dossier_id AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = OLD.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'extraction_unknown_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_submission_records_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_submission_records_no_delete BEFORE DELETE ON dossier_submission_records
WHEN NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.dossier_id = OLD.dossier_id AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = OLD.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'submission_record_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS dossier_grant_scopes_no_delete;
--> statement-breakpoint
CREATE TRIGGER dossier_grant_scopes_no_delete BEFORE DELETE ON dossier_grant_scopes
WHEN NOT EXISTS (SELECT 1 FROM dossier_grants grant JOIN dossier_deletion_requests request ON request.dossier_id = grant.dossier_id
  JOIN dossiers dossier ON dossier.id = grant.dossier_id WHERE grant.id = OLD.grant_id
    AND request.status = 'executing' AND request.execution_status = 'processing'
    AND request.lease_owner IS NOT NULL AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND dossier.status = 'deletion_pending' AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = grant.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'dossier_grant_scope_immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS intake_document_submitted_package_delete_guard;
--> statement-breakpoint
CREATE TRIGGER intake_document_submitted_package_delete_guard BEFORE DELETE ON intake_document_packages
WHEN OLD.status = 'submitted' AND NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request
  JOIN dossiers dossier ON dossier.id = request.dossier_id
  WHERE request.requested_by_account_id = OLD.account_id AND request.status = 'executing'
    AND request.execution_status = 'processing' AND request.lease_owner IS NOT NULL
    AND request.lease_expires_at > CURRENT_TIMESTAMP AND dossier.status = 'deletion_pending'
    AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = request.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'submitted package is immutable'); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS intake_document_submitted_file_delete_guard;
--> statement-breakpoint
CREATE TRIGGER intake_document_submitted_file_delete_guard BEFORE DELETE ON intake_document_files
WHEN EXISTS (SELECT 1 FROM intake_document_packages package WHERE package.id = OLD.package_id AND package.status = 'submitted')
  AND NOT EXISTS (SELECT 1 FROM dossier_deletion_requests request
    JOIN dossiers dossier ON dossier.id = request.dossier_id
    WHERE request.requested_by_account_id = OLD.account_id AND request.status = 'executing'
      AND request.execution_status = 'processing' AND request.lease_owner IS NOT NULL
      AND request.lease_expires_at > CURRENT_TIMESTAMP AND dossier.status = 'deletion_pending'
      AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
        WHERE hold.dossier_id = request.dossier_id AND hold.status = 'active'))
BEGIN SELECT RAISE(ABORT, 'submitted package membership is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_deletion_completion_guard
BEFORE UPDATE OF status ON dossiers
WHEN NEW.status = 'deleted' AND NOT EXISTS (
  SELECT 1 FROM dossier_deletion_requests request
  WHERE request.dossier_id = OLD.id AND request.status = 'executing'
    AND request.execution_status = 'processing' AND request.lease_owner IS NOT NULL
    AND request.lease_expires_at > CURRENT_TIMESTAMP
    AND NEW.last_mutation_id = 'deletion-complete:' || request.id || ':' || request.lease_owner
    AND NOT EXISTS (SELECT 1 FROM dossier_legal_holds hold
      WHERE hold.dossier_id = OLD.id AND hold.status = 'active')
    AND NOT EXISTS (SELECT 1 FROM dossier_deletion_items item
      WHERE item.deletion_request_id = request.id
        AND item.resource_kind LIKE 'r2_%' AND item.status <> 'deleted')
)
BEGIN SELECT RAISE(ABORT, 'deletion_completion_not_authorized'); END;

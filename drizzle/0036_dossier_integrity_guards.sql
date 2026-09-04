CREATE TRIGGER IF NOT EXISTS source_assets_immutable_identity
BEFORE UPDATE OF dossier_id, origin, storage_key, original_filename_encrypted,
  declared_content_type, size_bytes, uploaded_by_account_id, created_at ON source_assets
BEGIN
  SELECT RAISE(ABORT, 'source_asset_identity_immutable');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS source_assets_sha_write_once
BEFORE UPDATE OF sha256 ON source_assets
WHEN OLD.sha256 IS NOT NULL OR NEW.sha256 IS NULL
BEGIN
  SELECT RAISE(ABORT, 'source_asset_sha_write_once');
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS source_assets_storage_version_write_once
BEFORE UPDATE OF storage_version ON source_assets
WHEN OLD.storage_version IS NOT NULL OR NEW.storage_version IS NULL
BEGIN SELECT RAISE(ABORT, 'source_asset_storage_version_write_once'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS source_assets_verified_type_write_once
BEFORE UPDATE OF verified_content_type ON source_assets
WHEN OLD.verified_content_type IS NOT NULL OR NEW.verified_content_type IS NULL
BEGIN SELECT RAISE(ABORT, 'source_asset_verified_type_write_once'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS source_assets_no_delete
BEFORE DELETE ON source_assets BEGIN SELECT RAISE(ABORT, 'source_asset_tombstone_required'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_subject_content_no_update
BEFORE UPDATE OF dossier_id, subject_kind, relationship_key, pii_envelope, pii_key_id,
  version, supersedes_subject_id, created_at ON dossier_subjects
BEGIN SELECT RAISE(ABORT, 'dossier_subject_content_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_page_identity_no_update
BEFORE UPDATE OF dossier_id, source_asset_id, source_page_number, created_at ON dossier_pages
BEGIN SELECT RAISE(ABORT, 'dossier_page_identity_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_page_versions_no_update
BEFORE UPDATE ON dossier_page_versions BEGIN SELECT RAISE(ABORT, 'page_version_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_page_versions_no_delete
BEFORE DELETE ON dossier_page_versions BEGIN SELECT RAISE(ABORT, 'page_version_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_versions_no_update
BEFORE UPDATE ON dossier_document_versions BEGIN SELECT RAISE(ABORT, 'document_version_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_versions_no_delete
BEFORE DELETE ON dossier_document_versions BEGIN SELECT RAISE(ABORT, 'document_version_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_version_pages_no_update
BEFORE UPDATE ON dossier_document_version_pages BEGIN SELECT RAISE(ABORT, 'document_version_pages_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_version_pages_no_delete
BEFORE DELETE ON dossier_document_version_pages BEGIN SELECT RAISE(ABORT, 'document_version_pages_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_document_identity_no_update
BEFORE UPDATE OF dossier_id, subject_id, created_by_account_id, created_at ON dossier_documents
BEGIN SELECT RAISE(ABORT, 'dossier_document_identity_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_processing_runs_no_update_after_finish
BEFORE UPDATE ON dossier_processing_runs
WHEN OLD.status <> 'started'
BEGIN SELECT RAISE(ABORT, 'processing_run_finished'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_processing_artifacts_no_update
BEFORE UPDATE ON dossier_processing_artifacts BEGIN SELECT RAISE(ABORT, 'processing_artifact_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_processing_artifacts_no_delete
BEFORE DELETE ON dossier_processing_artifacts BEGIN SELECT RAISE(ABORT, 'processing_artifact_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_ocr_artifacts_no_update
BEFORE UPDATE ON dossier_ocr_artifacts BEGIN SELECT RAISE(ABORT, 'ocr_artifact_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_ocr_artifacts_no_delete
BEFORE DELETE ON dossier_ocr_artifacts BEGIN SELECT RAISE(ABORT, 'ocr_artifact_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_translation_artifacts_no_update
BEFORE UPDATE ON dossier_translation_artifacts BEGIN SELECT RAISE(ABORT, 'translation_artifact_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_translation_artifacts_no_delete
BEFORE DELETE ON dossier_translation_artifacts BEGIN SELECT RAISE(ABORT, 'translation_artifact_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_extraction_runs_no_update
BEFORE UPDATE ON dossier_extraction_runs BEGIN SELECT RAISE(ABORT, 'extraction_run_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_extraction_runs_no_delete
BEFORE DELETE ON dossier_extraction_runs BEGIN SELECT RAISE(ABORT, 'extraction_run_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_extraction_candidates_no_update
BEFORE UPDATE ON dossier_extraction_candidates BEGIN SELECT RAISE(ABORT, 'extraction_candidate_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_extraction_candidates_no_delete
BEFORE DELETE ON dossier_extraction_candidates BEGIN SELECT RAISE(ABORT, 'extraction_candidate_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_source_anchors_no_update
BEFORE UPDATE ON dossier_source_anchors BEGIN SELECT RAISE(ABORT, 'source_anchor_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_source_anchors_no_delete
BEFORE DELETE ON dossier_source_anchors BEGIN SELECT RAISE(ABORT, 'source_anchor_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_observation_content_no_update
BEFORE UPDATE OF dossier_id, subject_id, extraction_candidate_id, observation_kind,
  value_encrypted, source_type, confidence_bps, supersedes_observation_id,
  created_by_account_id, created_at ON dossier_observations
BEGIN SELECT RAISE(ABORT, 'observation_content_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_proceeding_identity_no_update
BEFORE UPDATE OF dossier_id, proceeding_kind, created_by_account_id, created_at ON dossier_proceedings
BEGIN SELECT RAISE(ABORT, 'proceeding_identity_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_proceeding_versions_no_update
BEFORE UPDATE ON dossier_proceeding_versions BEGIN SELECT RAISE(ABORT, 'proceeding_version_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_proceeding_versions_no_delete
BEFORE DELETE ON dossier_proceeding_versions BEGIN SELECT RAISE(ABORT, 'proceeding_version_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_deadline_confirmation_content_no_update
BEFORE UPDATE OF candidate_id, dossier_id, confirmed_due_on, rule_version_id,
  review_decision_id, confirmed_by_staff_id, qualification_id,
  supersedes_confirmation_id, created_at ON dossier_deadline_confirmations
BEGIN SELECT RAISE(ABORT, 'deadline_confirmation_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_deadline_confirmation_status_transition
BEFORE UPDATE OF status ON dossier_deadline_confirmations
WHEN NOT (OLD.status = 'active' AND NEW.status IN ('superseded','withdrawn'))
BEGIN SELECT RAISE(ABORT, 'deadline_confirmation_status_transition_invalid'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_deadline_confirmations_no_delete
BEFORE DELETE ON dossier_deadline_confirmations BEGIN SELECT RAISE(ABORT, 'deadline_confirmation_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_review_decisions_no_update
BEFORE UPDATE ON dossier_review_decisions BEGIN SELECT RAISE(ABORT, 'review_decision_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_review_decisions_no_delete
BEFORE DELETE ON dossier_review_decisions BEGIN SELECT RAISE(ABORT, 'review_decision_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_draft_versions_no_update
BEFORE UPDATE ON dossier_draft_versions BEGIN SELECT RAISE(ABORT, 'draft_version_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_draft_versions_no_delete
BEFORE DELETE ON dossier_draft_versions BEGIN SELECT RAISE(ABORT, 'draft_version_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_draft_citations_no_update
BEFORE UPDATE ON dossier_draft_citations BEGIN SELECT RAISE(ABORT, 'draft_citation_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_draft_citations_no_delete
BEFORE DELETE ON dossier_draft_citations BEGIN SELECT RAISE(ABORT, 'draft_citation_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_draft_identity_no_update
BEFORE UPDATE OF dossier_id, proceeding_id, draft_kind, created_by_kind,
  created_by_id, created_at ON dossier_drafts
BEGIN SELECT RAISE(ABORT, 'draft_identity_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_export_manifests_no_update
BEFORE UPDATE ON dossier_export_manifests BEGIN SELECT RAISE(ABORT, 'export_manifest_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_export_manifests_no_delete
BEFORE DELETE ON dossier_export_manifests BEGIN SELECT RAISE(ABORT, 'export_manifest_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_export_files_no_update
BEFORE UPDATE ON dossier_export_files BEGIN SELECT RAISE(ABORT, 'export_file_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_export_files_no_delete
BEFORE DELETE ON dossier_export_files BEGIN SELECT RAISE(ABORT, 'export_file_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_artifact_manifests_no_update
BEFORE UPDATE ON dossier_artifact_manifests BEGIN SELECT RAISE(ABORT, 'artifact_manifest_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_artifact_manifests_no_delete
BEFORE DELETE ON dossier_artifact_manifests BEGIN SELECT RAISE(ABORT, 'artifact_manifest_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_extraction_unknowns_no_update
BEFORE UPDATE ON dossier_extraction_unknowns BEGIN SELECT RAISE(ABORT, 'extraction_unknown_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_extraction_unknowns_no_delete
BEFORE DELETE ON dossier_extraction_unknowns BEGIN SELECT RAISE(ABORT, 'extraction_unknown_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_submission_records_no_update
BEFORE UPDATE ON dossier_submission_records BEGIN SELECT RAISE(ABORT, 'submission_record_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_submission_records_no_delete
BEFORE DELETE ON dossier_submission_records BEGIN SELECT RAISE(ABORT, 'submission_record_immutable'); END;
CREATE TRIGGER IF NOT EXISTS dossier_audit_events_no_update
BEFORE UPDATE ON dossier_audit_events BEGIN SELECT RAISE(ABORT, 'audit_event_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_audit_events_no_delete
BEFORE DELETE ON dossier_audit_events BEGIN SELECT RAISE(ABORT, 'audit_event_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_content_access_no_update
BEFORE UPDATE ON dossier_content_access_events BEGIN SELECT RAISE(ABORT, 'content_access_event_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_content_access_no_delete
BEFORE DELETE ON dossier_content_access_events BEGIN SELECT RAISE(ABORT, 'content_access_event_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grant_content_no_update
BEFORE UPDATE OF dossier_id, grantee_kind, grantee_id, purpose_key,
  granted_by_account_id, valid_from, valid_until, created_at ON dossier_grants
BEGIN SELECT RAISE(ABORT, 'dossier_grant_content_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grant_scopes_no_update
BEFORE UPDATE ON dossier_grant_scopes BEGIN SELECT RAISE(ABORT, 'dossier_grant_scope_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS dossier_grant_scopes_no_delete
BEFORE DELETE ON dossier_grant_scopes BEGIN SELECT RAISE(ABORT, 'dossier_grant_scope_immutable'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS four_eye_no_self_approval
BEFORE INSERT ON four_eye_approvals
WHEN EXISTS (
  SELECT 1 FROM four_eye_actions
  WHERE id = NEW.action_id AND requested_by_staff_id = NEW.approved_by_staff_id
)
BEGIN SELECT RAISE(ABORT, 'four_eye_self_approval_forbidden'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS second_review_no_same_reviewer
BEFORE INSERT ON dossier_second_reviews
WHEN EXISTS (
  SELECT 1 FROM dossier_review_decisions
  WHERE id = NEW.first_decision_id AND reviewer_staff_id = NEW.second_reviewer_staff_id
)
BEGIN SELECT RAISE(ABORT, 'second_review_same_reviewer_forbidden'); END;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_owner_revision_idx ON dossiers(owner_account_id, revision);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_audit_actor_idx ON dossier_audit_events(actor_kind, actor_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dossier_grant_expiry_idx ON dossier_grants(status, valid_until, dossier_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS dossier_audit_linear_chain_unique
  ON dossier_audit_events(COALESCE(dossier_id, ''), COALESCE(previous_hash, ''));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS dossier_review_target_version_unique
  ON dossier_review_items(review_kind, target_kind, target_id, COALESCE(target_version, 0));

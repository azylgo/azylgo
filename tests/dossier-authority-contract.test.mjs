import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("dossier v2 authority is fail-closed and does not inherit legacy roles", async () => {
  const [principal, authority, applicantRoute, workRoute] = await Promise.all([
    read("../lib/server/authorization/principal.ts"),
    read("../lib/server/authorization/dossier-authority.ts"),
    read("../app/api/v2/me/dossier/[...resource]/route.ts"),
    read("../app/api/v2/work/[...resource]/route.ts"),
  ]);
  assert.match(principal, /x-azylgo-staff-subject/);
  assert.match(principal, /host !== "staff\.azylgo\.pl"/);
  assert.match(principal, /WHERE access_subject = \? AND status = 'active'/);
  assert.match(principal, /staff_capability_assignments/);
  assert.match(principal, /requireProfessionalPrincipal/);
  assert.match(principal, /EXTERNAL_PROFESSIONAL_ROLES/);
  assert.match(principal, /WHERE account_id = \? AND status = 'active'/);
  assert.match(principal, /requireWorkPrincipal/);
  assert.doesNotMatch(principal, /system_admin|role\s*===\s*["'](?:helper|volunteer|lawyer|organization_staff)/);
  assert.match(authority, /dossier_queue_assignments/);
  assert.match(authority, /dossier_grants/);
  assert.match(authority, /dossier_jit_access/);
  assert.match(authority, /professional_qualifications/);
  assert.doesNotMatch(authority, /system_admin|account_roles|role\s*===/);
  assert.match(applicantRoute, /requireApplicantSession/);
  assert.match(applicantRoute, /requireSameOrigin/);
  assert.match(applicantRoute, /requireIdempotencyKey/);
  assert.match(applicantRoute, /parseIfMatch/);
  assert.doesNotMatch(applicantRoute, /accountId\s*[:=]\s*body|owner_account_id\s*[:=]\s*body/);
  assert.match(workRoute, /requireStaffDossierAuthority/);
  assert.match(workRoute, /requireWorkPrincipal/);
});

test("AI output remains a sourced proposal and cannot confirm a deadline or submit", async () => {
  const [internalCommands, applicantCommands, migrations] = await Promise.all([
    read("../db/dossier/internal-commands.ts"),
    read("../db/dossier/applicant-commands.ts"),
    Promise.all([
      read("../drizzle/0029_dossier_processing_and_candidates.sql"),
      read("../drizzle/0030_dossier_evidence_proceedings_and_deadlines.sql"),
      read("../drizzle/0033_dossier_drafts_exports_and_submissions.sql"),
      read("../drizzle/0035_dossier_governance_and_operations.sql"),
    ]).then((parts) => parts.join("\n")),
  ]);
  assert.match(internalCommands, /inferenceUse:\s*"inference_only"/);
  assert.match(internalCommands, /evaluationRunId/);
  assert.match(internalCommands, /pageVersionId/);
  assert.match(internalCommands, /excerptSha256/);
  assert.match(internalCommands, /machine_candidate/);
  assert.match(internalCommands, /AI drafts may cite only confirmed observations/);
  assert.doesNotMatch(internalCommands, /INSERT INTO dossier_deadline_confirmations/);
  assert.doesNotMatch(internalCommands, /INSERT INTO dossier_submission_records/);
  assert.doesNotMatch(applicantCommands, /INSERT INTO dossier_deadline_confirmations/);
  assert.doesNotMatch(applicantCommands, /INSERT INTO dossier_submission_records/);
  assert.match(migrations, /inference_only/);
  assert.doesNotMatch(migrations, /training_dataset|training_examples|fine_tun/i);
});

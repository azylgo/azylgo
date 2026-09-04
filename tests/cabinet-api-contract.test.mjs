import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("cabinet v2 uses a stable private envelope and revision ETags", async () => {
  const http = await read("../lib/server/http/private-api.ts");
  assert.match(http, /JSON\.stringify\(\{ data, meta \}\)/);
  assert.match(http, /messageKey/);
  assert.match(http, /currentVersion/);
  assert.match(http, /private, no-store/);
  assert.match(http, /etag.*rev-/s);
  assert.match(http, /requestId/);
  assert.match(http, /reader\.read\(\)/);
  assert.match(http, /reader\.cancel\(\)/);
});

test("upload session contract bridges the existing real multipart uploader", async () => {
  const [adapter, commands, route, dispatch] = await Promise.all([
    read("../db/dossier/adapter-intake-r1.ts"),
    read("../db/dossier/applicant-commands.ts"),
    read("../app/api/v2/me/dossier/[...resource]/route.ts"),
    read("../lib/server/http/processing-dispatch.ts"),
  ]);
  assert.match(adapter, /kind:\s*"intake_r1_bridge"/);
  assert.match(adapter, /createUrl:\s*"\/api\/portal\/intake\/documents\/uploads"/);
  assert.match(adapter, /packageId/);
  assert.match(adapter, /getOwnedIntakeDocumentUpload/);
  assert.match(commands, /intakeFileIds/);
  assert.match(commands, /origin, storage_key/);
  assert.match(commands, /'intake_r1'/);
  assert.match(commands, /dossier_processing_jobs/);
  assert.match(commands, /processingJobs/);
  assert.match(route, /dispatchDossierProcessingJobs/);
  assert.match(dispatch, /DOCUMENT_PROCESSING_QUEUE/);
  assert.match(dispatch, /schemaVersion:\s*1/);
  assert.match(dispatch, /retry_required/);
  assert.match(dispatch, /Promise\.allSettled/);
});

test("applicant, professional, and internal route groups are present", async () => {
  const routes = await Promise.all([
    read("../app/api/v2/me/dossier/route.ts"),
    read("../app/api/v2/me/dossier/[...resource]/route.ts"),
    read("../app/api/v2/work/[...resource]/route.ts"),
    read("../app/api/v2/internal/[...resource]/route.ts"),
  ]);
  assert.ok(routes.every((source) => /force-dynamic/.test(source)));
  assert.match(routes[0], /recordContentAccess/);
  assert.match(routes[2], /staffReviewQueue/);
  assert.match(routes[3], /executeInternalCommand/);
});

test("export requests dispatch opaque jobs and expose only authenticated private downloads", async () => {
  const [route, dispatch, download] = await Promise.all([
    read("../app/api/v2/me/dossier/[...resource]/route.ts"),
    read("../lib/server/http/export-dispatch.ts"),
    read("../app/api/v2/me/dossier/exports/[exportId]/download/route.ts"),
  ]);
  assert.match(route, /dispatchDossierExport/);
  assert.match(route, /exportJobs/);
  assert.match(dispatch, /DOSSIER_EXPORT_QUEUE/);
  assert.match(dispatch, /retry_required/);
  assert.match(download, /requireApplicantSession/);
  assert.match(download, /requested_by_id = \?/);
  assert.match(download, /recordContentAccess/);
  assert.match(download, /customMetadata\?\.sha256/);
});

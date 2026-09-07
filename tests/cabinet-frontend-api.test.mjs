import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("cabinet client limits requests to v2 and protects every mutation", async () => {
  const source = await read("../shared/ui/cabinet-api.ts");
  assert.match(source, /const API_PREFIX = "\/api\/v2\/"/);
  assert.match(source, /credentials: "same-origin"/);
  assert.match(source, /cache: "no-store"/);
  assert.match(source, /"Idempotency-Key": idempotencyKey/);
  assert.match(source, /headers\["If-Match"\] = `"\$\{options\.version\}"`/);
  assert.match(source, /status === 409 \? "VERSION_CONFLICT"/);
  assert.doesNotMatch(source, /accountId|ownerId/);
});

test("document upload uses the v2 session and the hardened EU R2 bridge", async () => {
  const source = await read("../app/konto/documents/DocumentUploadScreen.tsx");
  assert.match(source, /\/api\/v2\/me\/dossier\/upload-sessions/);
  assert.match(source, /action: "create"/);
  assert.match(source, /action: "complete"/);
  assert.match(source, /intakeFileIds/);
  assert.match(source, /\.r2\\\.cloudflarestorage\\\.com/);
  assert.match(source, /UNSAFE_UPLOAD_TARGET/);
  assert.match(source, /If-Match|version: activeSession\.version/);
  assert.match(source, /const PART_UPLOAD_CONCURRENCY = 3/);
  assert.match(source, /const FILE_UPLOAD_CONCURRENCY = 3/);
  assert.equal((source.match(/Promise\.all\(Array\.from\(/g) ?? []).length, 2);
  assert.match(source, /const fileIds = new Array<string>\(files\.length\)/);
  assert.match(source, /fileIds\[index\] = await sendFile/);
  assert.match(source, /xhrRef\.current\.delete\(xhr\)/);
  assert.doesNotMatch(source, /fetch\([^\n]*https?:\/\//);
});

test("document studio, exports, and invitations send the backend command vocabulary", async () => {
  const [studio, routes, invitation, commands] = await Promise.all([
    read("../app/konto/documents/DocumentStudioScreen.tsx"),
    read("../app/konto/CabinetRoute.tsx"),
    read("../app/konto/GrantInviteScreen.tsx"),
    read("../db/dossier/applicant-commands.ts"),
  ]);
  assert.match(studio, /operation:\s*"rotate"/);
  assert.match(studio, /pageVersionId:/);
  assert.match(studio, /\/api\/v2\/me\/dossier\/assembly-suggestions\/\$\{encodeURIComponent\(state\.assembly\.id\)\}/);
  assert.match(studio, /action:\s*"accept"/);
  assert.match(studio, /pageVersionIds:\s*group\.pages\.map/);
  assert.match(studio, /title:\s*group\.title\.trim\(\)/);
  assert.match(studio, /classificationKey:\s*group\.classificationKey/);
  assert.doesNotMatch(studio, /operation:\s*"reorder"|\bpageIds:/);
  assert.match(routes, /payload:\s*\{ exportKind:\s*"case_bundle" \}/);
  assert.match(invitation, /granteeKind:\s*"account"/);
  assert.match(invitation, /granteeEmail:/);
  assert.match(invitation, /purposeKey:\s*"case_support"/);
  assert.match(invitation, /resourceKind:\s*"dossier".*resourceId:\s*"\*".*action:\s*"read"/s);
  assert.match(commands, /SELECT id FROM accounts WHERE lower\(email\) = \?/);
  assert.match(commands, /Provide exactly one grant recipient identifier/);
});

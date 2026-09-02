import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { verifyLifeToLawBaseline } from "../scripts/verify-life-to-law-production-baseline.mjs";

const execFileAsync = promisify(execFile);

test("checked-in v1 config enables onboarding intake with one restricted auth mail binding", async () => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(verifyLifeToLawBaseline(config, { sourceConfig: true }), true);
  assert.equal(config.vars.AZYLGO_LIFE_TO_LAW_ENABLED, "true");
  assert.equal(config.vars.AZYLGO_INTAKE_R1_ENABLED, "true");
  assert.equal(config.vars.AZYLGO_DOCUMENT_UPLOAD_MODE, "worker_proxy");
  assert.deepEqual(config.send_email, [{
    name: "AUTH_EMAIL",
    allowed_sender_addresses: ["no-reply@auth.azylgo.pl"],
  }]);
  assert.equal(config.ai, undefined);
  assert.deepEqual(config.services, [{
    binding: "PRIVATE_AI_SERVICE",
    service: "azylgo-private-ai-eu",
  }]);
  assert.deepEqual(config.workflows, [{
    name: "azylgo-private-ai-document-analysis",
    binding: "PRIVATE_AI_DOCUMENT_ANALYSIS",
    class_name: "PrivateAiDocumentAnalysisWorkflow",
  }]);
  assert.deepEqual(config.triggers, { crons: ["17 * * * *", "*/5 * * * *"] });
  assert.equal(config.secrets_store_secrets, undefined);
  assert.deepEqual(config.routes.map((route) => route.pattern), ["azylgo.pl"]);
  for (const forbidden of ["queues", "durable_objects"]) {
    assert.equal(config[forbidden], undefined);
  }
});

test("canonical v1 baseline rejects legacy admin, review, processor and scheduler topology", async () => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  for (const name of [
    "AZYLGO_ADMIN_UI_ENABLED",
    "AZYLGO_REVIEW_UI_ENABLED",
    "AZYLGO_POST_REVIEW_UNLOCK_ENABLED",
  ]) {
    assert.throws(
      () => verifyLifeToLawBaseline({
        ...config,
        vars: { ...config.vars, [name]: "true" },
      }, { sourceConfig: true }),
      new RegExp(name + " must equal"),
    );
  }
  assert.throws(
    () => verifyLifeToLawBaseline({
      ...config,
      services: [{ binding: "INTAKE_PROCESSING_SERVICE", service: "legacy-processor" }],
    }, { sourceConfig: true }),
    /PRIVATE_AI_SERVICE must be the only exact Worker service binding/,
  );
  for (const triggers of [
    undefined,
    { crons: ["0 * * * *"] },
    { crons: ["17 * * * *"] },
    { crons: ["*/5 * * * *", "17 * * * *"] },
    { crons: ["17 * * * *", "*/5 * * * *", "0 * * * *"] },
    { crons: ["17 * * * *", "*/5 * * * *"], extra: true },
  ]) {
    assert.throws(
      () => verifyLifeToLawBaseline({ ...config, triggers }, { sourceConfig: true }),
      /release-smoke cron/,
    );
  }
});

test("account routing uses an independent Life to Law gate", async () => {
  const page = await readFile(new URL("../app/konto/page.tsx", import.meta.url), "utf8");
  const gate = await readFile(new URL("../lib/life-to-law-feature.ts", import.meta.url), "utf8");
  assert.match(page, /isLifeToLawEnabled\(\)/);
  assert.match(page, /intakeEnabled=\{intakeEnabled\}/);
  assert.match(gate, /AZYLGO_LIFE_TO_LAW_ENABLED/);
});

test("same-origin document proxy streams directly into bound R2 and is capped at 10 MB", async () => {
  const storage = await readFile(new URL("../lib/intake-documents-storage.ts", import.meta.url), "utf8");
  const route = await readFile(
    new URL("../app/api/portal/intake/documents/uploads/[uploadId]/parts/[partNumber]/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(storage, /INTAKE_DOCUMENT_PROXY_MAX_BYTES/);
  assert.match(storage, /bucket\.put\(file\.objectKey, input\.body/);
  assert.doesNotMatch(storage, /arrayBuffer\(\)/);
  assert.match(route, /export async function PUT/);
  assert.match(route, /request\.body/);
  assert.match(route, /INTAKE_DOCUMENT_PROXY_MAX_BYTES/);
});

test("generated Wrangler config accepts only the build-local entry point", async () => {
  const source = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  const generated = {
    ...source,
    main: "index.js",
    assets: { directory: "../client", binding: "ASSETS" },
    d1_databases: [{
      binding: "DB",
      database_name: "azylgo-portal",
      database_id: "8461e55b-993f-4800-b973-d34a3bf7979e",
    }],
    r2_buckets: [{ binding: "BUCKET", bucket_name: "azylgo-documents" }],
    secrets_store_secrets: [{
      binding: "INTAKE_PII_KEY_CURRENT",
      store_id: "0123456789abcdef0123456789abcdef",
      secret_name: "intake-pii-current",
    }],
    services: [{
      binding: "PRIVATE_AI_SERVICE",
      service: "azylgo-private-ai-eu",
    }],
  };
  assert.equal(verifyLifeToLawBaseline(generated, { sourceConfig: false }), true);
  assert.throws(
    () => verifyLifeToLawBaseline({
      ...generated,
      assets: { directory: "./dist/client", binding: "ASSETS" },
    }, { sourceConfig: false }),
    /ASSETS must bind \.\.\/client/,
  );
  assert.throws(
    () => verifyLifeToLawBaseline({ ...generated, main: "../index.js" }, { sourceConfig: false }),
    /entry point is invalid/,
  );
  assert.throws(
    () => verifyLifeToLawBaseline({ ...generated, ai: { binding: "AI" } }, { sourceConfig: false }),
    /hosted Workers AI bindings are forbidden/,
  );
  for (const services of [
    [],
    [{ binding: "PRIVATE_AI_SERVICE", service: "foreign-private-ai" }],
    [{ binding: "PRIVATE_AI_SERVICE", service: "azylgo-private-ai-eu", remote: true }],
    [
      { binding: "PRIVATE_AI_SERVICE", service: "azylgo-private-ai-eu" },
      { binding: "FOREIGN_SERVICE", service: "foreign-worker" },
    ],
  ]) {
    assert.throws(
      () => verifyLifeToLawBaseline({ ...generated, services }, { sourceConfig: false }),
      /PRIVATE_AI_SERVICE must be the only exact Worker service binding/,
    );
  }
  for (const workflows of [
    [],
    [{ name: "foreign", binding: "PRIVATE_AI_DOCUMENT_ANALYSIS", class_name: "PrivateAiDocumentAnalysisWorkflow" }],
    [{ name: "azylgo-private-ai-document-analysis", binding: "PRIVATE_AI_DOCUMENT_ANALYSIS", class_name: "ForeignWorkflow" }],
  ]) {
    assert.throws(
      () => verifyLifeToLawBaseline({ ...generated, workflows }, { sourceConfig: false }),
      /PRIVATE_AI_DOCUMENT_ANALYSIS must be the only exact Workflow binding/,
    );
  }
});

test("production deployment reconstructs the exact private AI service and Workflow bindings", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  assert.equal((workflow.match(/config\.services =/g) || []).length, 1);
  assert.equal((workflow.match(/config\.workflows =/g) || []).length, 1);
  assert.match(workflow, /config\.services = \[\{[\s\S]*?binding: "PRIVATE_AI_SERVICE",[\s\S]*?service: "azylgo-private-ai-eu",[\s\S]*?\}\];/);
  assert.match(workflow, /config\.workflows = \[\{[\s\S]*?name: "azylgo-private-ai-document-analysis",[\s\S]*?binding: "PRIVATE_AI_DOCUMENT_ANALYSIS",[\s\S]*?class_name: "PrivateAiDocumentAnalysisWorkflow",[\s\S]*?\}\];/);
  assert.doesNotMatch(workflow, /binding: "(?:INTAKE_PROCESSING_SERVICE|FOREIGN_SERVICE)"/);
});

test("production waits for private AI capability before any production mutation", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/deploy-cloudflare-production.yml", import.meta.url),
    "utf8",
  );
  const readiness = workflow.indexOf("Wait for the exact private AI Worker and capability before any production mutation");
  const mutationWindow = workflow.indexOf("Open the bounded production mutation window");
  const migrations = workflow.indexOf("Apply reviewed additive D1 migrations");
  const deployment = workflow.indexOf("Deploy Worker with complete v1 bindings");
  assert.ok(readiness > 0 && readiness < mutationWindow && mutationWindow < migrations && migrations < deployment);
  assert.match(workflow, /verify-private-ai-main-readiness\.mjs/);
  assert.match(workflow, /--timeout-ms 900000/);
});

test("baseline CLI recognizes the checked-in config on every host path separator", async () => {
  const script = fileURLToPath(
    new URL("../scripts/verify-life-to-law-production-baseline.mjs", import.meta.url),
  );
  const config = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
  const { stdout } = await execFileAsync(process.execPath, [script, "--config", config]);
  assert.equal(JSON.parse(stdout).verified, true);
});

test("the auth-mail binding has one configuration source", async () => {
  const viteConfig = await readFile(new URL("../vite.config.ts", import.meta.url), "utf8");
  assert.doesNotMatch(viteConfig, /send_email|AUTH_EMAIL|no-reply@auth\.azylgo\.pl/);
});

test("durable v1 notes describe one canonical deployment and no stale Intake split", async () => {
  const [baseline, handoff, sourceOfTruth, decisions, releaseContract] = await Promise.all([
    readFile(new URL("../docs/working-life-to-law-production-baseline.md", import.meta.url), "utf8"),
    readFile(new URL("../docs/HANDOFF.md", import.meta.url), "utf8"),
    readFile(new URL("../docs/architecture/source-of-truth.md", import.meta.url), "utf8"),
    readFile(new URL("../docs/product-decisions.md", import.meta.url), "utf8"),
    readFile(new URL("../docs/releases/v1.md", import.meta.url), "utf8"),
  ]);

  assert.match(baseline, /one core-application production workflow/i);
  assert.match(baseline, /Life → Law and Intake R1 are enabled together/);
  assert.match(baseline, /live bounded GET-only public-auth probe/i);
  assert.match(baseline, /actual Cloudflare Email Sending and Routing/i);
  assert.match(baseline, /five-minute production signup/i);
  assert.match(baseline, /\/api\/auth\/get-session/);
  assert.match(baseline, /60-second late-write window/i);
  assert.match(baseline, /exact\s+built artifact with ephemeral bindings remains deterministic defense in depth/i);
  assert.match(sourceOfTruth, /sole core-application production release workflow/i);
  assert.match(sourceOfTruth, /sole active application production mutation path/i);
  assert.match(sourceOfTruth, /poczta\.azylgo\.pl.*frozen/is);
  assert.match(sourceOfTruth, /separately designed v1\.1 workflow/i);
  assert.doesNotMatch(sourceOfTruth, /configure-poczta-sites-domain\.yml/);
  assert.match(sourceOfTruth, /bounded GET-only probe/);
  assert.match(sourceOfTruth, /smoke\.auth\.azylgo\.pl/);
  assert.match(sourceOfTruth, /client ID is tied by SHA-256/i);
  assert.match(sourceOfTruth, /exactly one OAuth state/i);
  assert.match(sourceOfTruth, /S256 PKCE/i);
  assert.match(sourceOfTruth, /`17 \* \* \* \*` scheduled reconciler/i);
  assert.match(sourceOfTruth, /protected root MX, SPF, DKIM, DMARC and Proton-verification records/i);
  assert.match(sourceOfTruth, /SHA-256-derived\s+name, exact `azylgo` action, API source, priority and rule ID prove ownership/i);
  assert.match(sourceOfTruth, /exact `308` aliases/);
  assert.match(handoff, /After e-mail verification and before account-specific onboarding/);
  assert.match(handoff, /provider UI, user consent,\s+a real authorization code, callback token exchange\s+and account linking are not\s+invoked/i);
  assert.match(handoff, /route removal, signed-identity expiry, a 60-second late-write barrier/i);
  assert.match(
    releaseContract,
    /final integrated local run.*complete suite\s+reported `\d+` tests: `\d+` passed, `0` failed and `1` environment-only/is,
  );
  assert.match(releaseContract, /HTTP `400 invalid_grant`/i);
  assert.match(releaseContract, /client-ID SHA-256 digest\s+binds that probe/i);
  assert.match(releaseContract, /one Google\s+OAuth state row/i);
  assert.match(releaseContract, /exact temporary mail\s+rule is removed first/i);
  assert.match(releaseContract, /foreign, future or ambiguous rules are\s+preserved/i);
  assert.match(releaseContract, /exact-built-artifact flow as deterministic defense in depth/i);
  assert.match(decisions, /Rejestracja i logowanie zbierają wyłącznie dane uwierzytelniające/);
  assert.match(decisions, /`w procedurze`, `poza procedurą` albo `nie wiem`/);
  assert.match(decisions, /przepływy v1 obsługują 13 zatwierdzonych/);
  assert.doesNotMatch(decisions, /Pierwszy etap portalu powstaje wyłącznie po polsku/);
  assert.match(decisions, /Publiczna strona nie uruchamia Navigatora/);
  assert.match(decisions, /Navigator i wszystkie funkcje sprawy wymagają rejestracji\s+albo logowania/);
  assert.doesNotMatch(decisions, /Publiczne rozpoznanie bez konta/);
  assert.doesNotMatch(decisions, /Rejestracja i logowanie pojawiają się dopiero/);

  for (const document of [baseline, handoff, sourceOfTruth]) {
    assert.doesNotMatch(document, /without enabling unfinished Intake R1 infrastructure/i);
    assert.doesNotMatch(document, /advanced Intake R1 deployment is preserved as a manual-only workflow/i);
    assert.doesNotMatch(document, /Intake R1, admin, review and post-review unlock remain disabled/i);
  }
});

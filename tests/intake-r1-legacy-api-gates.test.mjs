import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const legacyRoutes = [
  "../app/api/portal/route.ts",
  "../app/api/portal/onboarding/route.ts",
  "../app/api/portal/case/route.ts",
  "../app/api/portal/case/document/route.ts",
  "../app/api/portal/case/document/analysis/route.ts",
  "../app/api/portal/access/route.ts",
  "../app/api/portal/authorization/route.ts",
  "../app/api/portal/handover/route.ts",
];

test("every pre-R1 portal API rejects self accounts server-side", async () => {
  const sources = await Promise.all(
    legacyRoutes.map((path) => readFile(new URL(path, import.meta.url), "utf8")),
  );
  for (const source of sources) {
    assert.match(source, /assertR1LegacyRouteAccess\(user\)/);
  }
});

test("release flags keep review and post-review surfaces disabled", async () => {
  const [feature, config, intakeConfig] = await Promise.all([
    readFile(new URL("../lib/intake-r1-feature.ts", import.meta.url), "utf8"),
    readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"),
    readFile(new URL("../config/wrangler.intake-r1.jsonc", import.meta.url), "utf8"),
  ]);
  assert.match(feature, /AZYLGO_INTAKE_R1_ENABLED/);
  assert.match(feature, /AZYLGO_REVIEW_UI_ENABLED/);
  assert.match(feature, /AZYLGO_POST_REVIEW_UNLOCK_ENABLED/);
  assert.match(config, /"AZYLGO_INTAKE_R1_ENABLED": "false"/);
  assert.match(intakeConfig, /"AZYLGO_INTAKE_R1_ENABLED": "true"/);
  assert.match(config, /"AZYLGO_REVIEW_UI_ENABLED": "false"/);
  assert.match(config, /"AZYLGO_POST_REVIEW_UNLOCK_ENABLED": "false"/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("release entry points fail fast on the complete localization contract", async () => {
  const [packageJson, pullRequest, production] = await Promise.all([
    readFile(new URL("package.json", root), "utf8").then(JSON.parse),
    readFile(new URL(".github/workflows/validate-pull-request.yml", root), "utf8"),
    readFile(new URL(".github/workflows/deploy-cloudflare-production.yml", root), "utf8"),
  ]);

  const i18n = packageJson.scripts["check:i18n"];
  for (const gate of [
    "scripts/verify-translations.mjs",
    "scripts/verify-ui-copy.mjs",
    "scripts/verify-locale-architecture.mjs",
  ]) {
    assert.match(i18n, new RegExp(gate.replaceAll(".", "\\.")));
  }
  assert.ok(packageJson.scripts["release:check"].startsWith("npm run check:i18n && "));

  for (const [workflow, buildCommand] of [
    [pullRequest, "npm test"],
    [production, "npm run build"],
  ]) {
    const translationGate = workflow.indexOf("npm run check:i18n");
    const build = workflow.indexOf(buildCommand);
    assert.ok(translationGate >= 0 && build > translationGate);
  }
});

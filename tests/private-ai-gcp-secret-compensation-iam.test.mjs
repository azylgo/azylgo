import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const moduleDirectory = join(repository, "private-ai", "infra", "gcp-cloud-run");

async function source(relative) {
  return readFile(join(moduleDirectory, relative), "utf8");
}

function terraformResourceBlocks(value) {
  const blocks = [];
  const header = /resource\s+"([^"]+)"\s+"([^"]+)"\s*\{/g;
  for (const match of value.matchAll(header)) {
    let depth = 1;
    let inString = false;
    let escaped = false;
    let end = match.index + match[0].length;
    for (; end < value.length && depth > 0; end += 1) {
      const character = value[end];
      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === '"') inString = false;
      } else if (character === '"') inString = true;
      else if (character === "{") depth += 1;
      else if (character === "}") depth -= 1;
    }
    assert.equal(depth, 0, `unterminated Terraform resource ${match[1]}.${match[2]}`);
    blocks.push({ type: match[1], name: match[2], source: value.slice(match.index, end) });
  }
  return blocks;
}

test("secret-version compensation is resource-level on exactly two secrets and cannot read payloads", async () => {
  const [foundation, locals, outputs] = await Promise.all([
    source("foundation.tf"), source("locals.tf"), source("outputs.tf"),
  ]);
  const scope = locals.match(/control_plane_secret_ids\s*=\s*\{([\s\S]*?)\r?\n\s*\}/);
  assert.ok(scope);
  assert.deepEqual([...scope[1].matchAll(/=\s*"([^"]+)"/g)].map((match) => match[1]).sort(), [
    "azylgo-cloudflare-tunnel-token",
    "azylgo-private-ai-tunnel-hmac",
  ]);

  const bindings = terraformResourceBlocks(foundation).filter(({ name }) =>
    name === "github_version_adder" || name === "github_version_manager");
  assert.deepEqual(bindings.map(({ type, name }) => `${type}.${name}`).sort(), [
    "google_secret_manager_secret_iam_member.github_version_adder",
    "google_secret_manager_secret_iam_member.github_version_manager",
  ]);
  assert.deepEqual(bindings.map(({ source: block }) => block.match(/role\s*=\s*"([^"]+)"/)[1]).sort(), [
    "roles/secretmanager.secretVersionAdder",
    "roles/secretmanager.secretVersionManager",
  ]);
  for (const { source: block } of bindings) {
    assert.match(block, /for_each = var\.provision_resources \? local\.control_plane_secret_ids : \{\}/);
    assert.match(block, /project\s+=\s+var\.project_id/);
    assert.match(block, /secret_id\s+=\s+google_secret_manager_secret\.runtime\[each\.key\]\.id/);
    assert.doesNotMatch(block, /secretAccessor|secretmanager\.versions\.access/);
  }
  const adder = bindings.find(({ name }) => name === "github_version_adder").source;
  const manager = bindings.find(({ name }) => name === "github_version_manager").source;
  assert.match(adder, /member\s+=\s+"serviceAccount:\$\{google_service_account\.github_secret_importer\[0\]\.email\}"/);
  assert.match(manager, /member\s+=\s+google_secret_manager_secret_iam_member\.github_version_adder\[each\.key\]\.member/);

  const terraformNames = (await readdir(moduleDirectory)).filter((name) => name.endsWith(".tf")).sort();
  const allTerraform = (await Promise.all(terraformNames.map((name) => source(name)))).join("\n");
  const allResources = terraformResourceBlocks(allTerraform);
  const importer = "google_service_account.github_secret_importer[0].email";
  const importerSecretBindings = allResources.filter((block) =>
    block.type === "google_secret_manager_secret_iam_member" &&
    (block.source.includes(importer) || block.source.includes("github_version_adder[each.key].member")));
  assert.deepEqual(importerSecretBindings.map(({ name }) => name).sort(), [
    "github_version_adder",
    "github_version_manager",
  ]);
  assert.equal(allResources.filter((block) =>
    block.type.startsWith("google_project_iam_") &&
    /roles\/secretmanager\.(?:secretVersionAdder|secretVersionManager|secretAccessor)/.test(block.source)).length, 0);
  assert.match(outputs, /secret_scope\s+=\s+"resource-level-exact-two"/);
  assert.match(outputs, /lifecycle_compensation\s+=\s+"roles\/secretmanager\.secretVersionManager"/);
  assert.match(outputs, /payload_access\s+=\s+false/);
  assert.match(outputs, /project_wide_secret_role\s+=\s+false/);
});

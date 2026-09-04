import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("the production processing Worker entry delegates internal POST reconcile requests", async () => {
  const [configSource, entry, service] = await Promise.all([
    read("../infra/cloudflare/processing.wrangler.jsonc"),
    read("../worker/dossier-processing-entry.ts"),
    read("../worker/intake-processing-service.ts"),
  ]);
  const config = JSON.parse(configSource);

  assert.equal(config.name, "azylgo-processing-eu");
  assert.equal(config.main, "../../worker/dossier-processing-entry.ts");
  assert.match(
    entry,
    /import \{ handleIntakeProcessingServiceRequest \} from "\.\/intake-processing-service";/,
  );
  assert.match(
    entry,
    /async fetch\(request: Request, env: ProcessingEnv\): Promise<Response> \{\s*return handleIntakeProcessingServiceRequest\(request, env\);\s*\}/,
  );
  assert.match(service, /if \(request\.method !== "POST"\) return internalJson\("METHOD_NOT_ALLOWED", 405\);/);
  assert.match(service, /if \(url\.pathname === "\/v1\/reconcile"\) return await handleReconcile\(request, runtime\);/);
});

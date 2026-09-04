import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("every v2 mutation surface requires origin, idempotency, and dossier CAS", async () => {
  const routes = await Promise.all([
    read("../app/api/v2/me/dossier/[...resource]/route.ts"),
    read("../app/api/v2/work/[...resource]/route.ts"),
    read("../app/api/v2/internal/[...resource]/route.ts"),
  ]);
  for (const route of routes) {
    assert.match(route, /requireSameOrigin\(request\)/);
    assert.match(route, /requireIdempotencyKey\(request\)/);
    assert.match(route, /parseIfMatch\(request\)/);
  }
  const idempotency = await read("../db/dossier/idempotency.ts");
  assert.match(idempotency, /request_hash !== requestHash/);
  assert.match(idempotency, /IDEMPOTENCY_CONFLICT/);
  assert.match(idempotency, /status = 'completed'/);
  assert.match(idempotency, /actor_kind = \? AND actor_id = \?/);
  const commands = await Promise.all([
    read("../db/dossier/applicant-commands.ts"),
    read("../db/dossier/staff-commands.ts"),
    read("../db/dossier/internal-commands.ts"),
  ]);
  for (const source of commands) {
    assert.match(source, /UPDATE dossiers SET revision = revision \+ 1/);
    assert.match(source, /last_mutation_id = \?/);
    assert.match(source, /PRECONDITION_FAILED/);
  }
});


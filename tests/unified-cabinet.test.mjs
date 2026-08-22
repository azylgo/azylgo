import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("keeps landing public and puts the unified cabinet behind the existing account session", async () => {
  const [landing, account, auth] = await Promise.all([read("app/page.tsx"), read("app/konto/page.tsx"), read("lib/portal-auth.ts")]);
  assert.match(landing, /href="\/rejestracja"/);
  assert.match(account, /getPortalUser\(\)/);
  assert.match(account, /V118Onboarding initialState/);
  assert.match(account, /v118State\.onboardingCompleted/);
  assert.match(account, /<CabinetShell/);
  assert.match(auth, /auth\.api\.getSession/);
});

test("offers one public Travel service inside the authenticated cabinet", async () => {
  const [surface, shell, worker] = await Promise.all([read("app/konto/CabinetSurfaces.tsx"), read("app/konto/CabinetShell.tsx"), read("worker/index.ts")]);
  assert.match(surface, /https:\/\/podroz\.azylgo\.pl\//);
  assert.match(surface, /<iframe/);
  assert.match(shell, /"travel"/);
  assert.match(worker, /frame-src https:\/\/podroz\.azylgo\.pl/);
});

test("keeps chat authenticated, account-scoped and unable to submit legal work", async () => {
  const [route, store, chat] = await Promise.all([read("app/api/portal/assistant/route.ts"), read("db/cabinet-chat.ts"), read("app/konto/CabinetChat.tsx")]);
  assert.match(route, /getPortalUser\(\)/);
  assert.match(route, /sameOrigin\(request\)/);
  assert.match(store, /WHERE account_id = \?/);
  assert.match(store, /audit_events/);
  assert.match(route, /Never submit/);
  assert.match(chat, /niczego nie wysyła do urzędu automatycznie/);
});

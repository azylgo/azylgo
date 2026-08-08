import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const fields = {
  applicantName: "Jan Kowalski",
  previousAddress: "ul. Stara 1, 00-001 Warszawa",
  newAddress: "ul. Nowa 2, 00-002 Warszawa",
  recipientName: "Szef Urzędu do Spraw Cudzoziemców",
  recipientAddress: "adres przepisany z ostatniego pisma",
  caseNumber: "DPU.123.2026",
  place: "Warszawa",
  documentDate: "2026-08-08",
  additionalInformation: "Proszę o dołączenie pisma do akt.",
};

test("address notice is deterministic, Polish and explicitly limited to KPA art. 41", async () => {
  const {
    normalizeV127AddressDraftFields,
    renderV127AddressDraft,
    validateV127AddressDraftFields,
  } = await import("../lib/v127-legal-workspace.ts");
  const normalized = normalizeV127AddressDraftFields(fields);
  assert.deepEqual(validateV127AddressDraftFields(normalized), []);
  const letter = renderV127AddressDraft(normalized);
  assert.match(letter, /ZAWIADOMIENIE O ZMIANIE ADRESU DO KORESPONDENCJI/);
  assert.match(letter, /art\. 41 § 1 Kodeksu postępowania administracyjnego/);
  assert.match(letter, /Proszę o kierowanie dalszej korespondencji/);
  assert.doesNotMatch(letter, /utrata prawa pobytu|wysłano|doręczono|gwarant/iu);
});

test("task engine exposes exactly one deterministic active next action", async () => {
  const { buildV127LegalTasks } = await import("../lib/v127-legal-workspace.ts");
  const workspace = {
    accountMode: "self",
    profileId: "profile-12345678",
    profileName: "Jan Kowalski",
    onboarding: null,
    onboardingCompleted: true,
    observations: [],
    proceedings: [],
    documents: [],
    pendingReviewCount: 0,
    nextAction: "upload_all_documents",
    uploadSession: null,
  };
  const legalCore = {
    answers: {},
    completed: false,
    updatedAt: "",
    map: { tracks: [], primaryActionKey: "complete_legal_map", reviewLevel: "R2" },
  };
  const result = buildV127LegalTasks(workspace, legalCore, []);
  assert.equal(result.primaryTask.key, "legal_map");
  assert.equal(result.tasks.filter((item) => item.status === "active").length, 1);
  assert.equal(result.tasks.find((item) => item.key === "documents").status, "available");

  const correction = buildV127LegalTasks(
    workspace,
    { ...legalCore, completed: true },
    [{
      id: "draft-12345678",
      profileId: workspace.profileId,
      kind: "address_change",
      status: "changes_requested",
      fields,
      renderedText: "projekt",
      sourceIds: ["administrativeCode"],
      decisionNote: "Popraw adres organu.",
      reviewedAt: "2026-08-08",
      updatedAt: "2026-08-08",
    }],
  );
  assert.equal(correction.primaryTask.key, "address_letter");
  assert.equal(correction.tasks.filter((item) => item.status === "active").length, 1);
});

test("v1.27 route derives identity from the server session and bounds writes", async () => {
  const route = await readFile(new URL("../app/api/portal/v127/route.ts", import.meta.url), "utf8");
  assert.match(route, /getPortalUser\(\)/);
  assert.match(route, /sameOrigin\(request\)/);
  assert.match(route, /MAX_REQUEST_BYTES = 32_000/);
  assert.doesNotMatch(route, /payload\.profileId|body\.profileId|x-user-id/i);
});

test("v1.27 durable draft migration and review effect are registered", async () => {
  const migration = await readFile(new URL("../drizzle/0019_v127_legal_mvp.sql", import.meta.url), "utf8");
  const journal = await readFile(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8");
  const config = await readFile(new URL("../drizzle.config.ts", import.meta.url), "utf8");
  const review = await readFile(new URL("../db/v118-review-effects.ts", import.meta.url), "utf8");
  assert.match(migration, /v127_legal_drafts/);
  assert.match(journal, /0019_v127_legal_mvp/);
  assert.match(config, /v127-schema/);
  assert.match(review, /legal_letter_draft/);
  assert.match(review, /changes_requested/);
});

test("letter UI separates draft, review and delivery states", async () => {
  const component = await readFile(new URL("../app/konto/V127LegalWorkspace.tsx", import.meta.url), "utf8");
  const print = await readFile(new URL("../app/konto/pisma/[draftId]/page.tsx", import.meta.url), "utf8");
  assert.match(component, /PROJEKT · NIE WYSŁANO/);
  assert.match(component, /nie wysyła go do urzędu/);
  assert.match(component, /Krok 1 z 4/);
  assert.match(print, /draft\.status !== "reviewed"/);
  assert.match(print, /Otwarcie, wydrukowanie ani zapisanie PDF nie wysyła pisma/);
});

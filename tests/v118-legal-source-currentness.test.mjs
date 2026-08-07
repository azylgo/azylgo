import assert from "node:assert/strict";
import test from "node:test";

import { LEGAL_SOURCES } from "../lib/legal-assurance.ts";

test("v1.18 uses the current consolidated protection act instead of the expired 2025 text", () => {
  assert.equal(LEGAL_SOURCES.protectionAct.canonicalUrl, "https://eli.gov.pl/eli/DU/2026/862/ogl");
  assert.match(LEGAL_SOURCES.protectionAct.legalStatus, /obowiązujący/);
  assert.doesNotMatch(LEGAL_SOURCES.protectionAct.canonicalUrl, /2025\/223/);
});

test("v1.18 pins the current consolidated administrative procedure sources", () => {
  assert.equal(LEGAL_SOURCES.administrativeCode.canonicalUrl, "https://eli.gov.pl/eli/DU/2025/1691/ogl");
  assert.equal(LEGAL_SOURCES.administrativeCourtAct.canonicalUrl, "https://eli.gov.pl/eli/DU/2026/143/ogl");
  assert.match(LEGAL_SOURCES.administrativeCourtAct.legalStatus, /obowiązujący/);
});

test("every legal source still exposes a public official guidance URL and review owner", () => {
  for (const source of Object.values(LEGAL_SOURCES)) {
    const url = new URL(source.url);
    assert.equal(url.protocol, "https:");
    assert.ok(["www.gov.pl", "bip.brpo.gov.pl"].includes(url.hostname));
    assert.match(source.reviewedAt, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(source.reviewOwner.length > 0);
    assert.ok(source.reviewEveryDays > 0);
  }
});

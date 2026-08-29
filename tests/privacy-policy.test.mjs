import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("privacy policy is public, linked and discloses the Google data boundary", async () => {
  const [page, landing, accountActions] = await Promise.all([
    read("../app/polityka-prywatnosci/page.tsx"),
    read("../app/components/LandingR1.tsx"),
    read("../app/konto/SelfAccountActions.tsx"),
  ]);

  assert.match(page, /Polityka prywatności AzylGo/);
  assert.match(page, /lang="pl" dir="ltr"/);
  assert.match(page, /admin@azylgo\.pl/);
  assert.match(page, /<code>openid<\/code>/);
  assert.match(page, /<code>email<\/code>/);
  assert.match(page, /<code>profile<\/code>/);
  assert.match(page, /Nie uzyskujemy dostępu do Gmaila, Dysku Google ani kontaktów/);
  assert.match(page, /Cloudflare Workers AI/);
  assert.doesNotMatch(page, /(?:30|90) dni/);
  assert.match(landing, /href="\/polityka-prywatnosci"/);
  assert.match(accountActions, /href="\/polityka-prywatnosci"/);
  assert.doesNotMatch(accountActions, /privacyUnavailable/);
});

test("privacy entry exists for every supported landing locale", async () => {
  const landing = await read("../app/content/landing-r4.ts");
  const localeBlocks = [...landing.matchAll(/^\s{2}"?([a-z]{2}(?:-[A-Z]{2})?)"?: \{\r?$/gm)]
    .map((match) => match[1]);
  const privacyLabels = [...landing.matchAll(/^\s{6}"privacy": /gm)];
  assert.equal(new Set(localeBlocks).size, 13);
  assert.equal(privacyLabels.length, 13);
});

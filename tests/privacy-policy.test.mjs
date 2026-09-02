import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("privacy policy is public, linked and discloses the Google data boundary", async () => {
  const [page, copy, landing, accountActions] = await Promise.all([
    read("../app/polityka-prywatnosci/page.tsx"),
    read("../app/content/privacy-policy-pl.ts"),
    read("../app/components/LandingR1.tsx"),
    read("../app/konto/SelfAccountActions.tsx"),
  ]);

  assert.match(page, /import \{ privacyPolicyPl \} from "\.\.\/content\/privacy-policy-pl"/);
  assert.match(page, /title: privacyPolicyPl\.metadata\.title/);
  assert.match(page, /description: privacyPolicyPl\.metadata\.description/);
  assert.match(page, /lang=\{copy\.locale\} dir=\{copy\.direction\}/);
  assert.match(page, /<code>\{privacyPolicyPl\.links\.googleScopes\.openid\}<\/code>/);
  assert.match(page, /<code>\{privacyPolicyPl\.links\.googleScopes\.email\}<\/code>/);
  assert.match(page, /<code>\{privacyPolicyPl\.links\.googleScopes\.profile\}<\/code>/);
  assert.doesNotMatch(page, /Polityka prywatności AzylGo/);
  assert.doesNotMatch(page, /admin@azylgo\.pl/);

  assert.match(copy, /locale: "pl"/);
  assert.match(copy, /direction: "ltr"/);
  assert.match(copy, /capability: "fixedPolishLegal"/);
  assert.match(copy, /Polityka prywatności AzylGo/);
  assert.match(copy, /Obowiązuje od 29 sierpnia 2026 r\./);
  assert.match(copy, /admin@azylgo\.pl/);
  assert.match(copy, /openid: "openid"/);
  assert.match(copy, /email: "email"/);
  assert.match(copy, /profile: "profile"/);
  assert.match(copy, /Nie uzyskujemy dostępu do Gmaila, Dysku Google ani kontaktów/);
  assert.match(copy, /samodzielnie utrzymywanej usługi AI AzylGo/);
  assert.match(copy, /Google Cloud zapewnia w UE wydzielone zasoby obliczeniowe, prywatną sieć/);
  assert.match(copy, /odrębne od opcjonalnego logowania Google/);
  assert.match(copy, /wyłącznie przez prywatną sieć/);
  assert.match(copy, /nie korzystamy z hostowanego modelu ani zewnętrznego zastępstwa/);
  assert.match(copy, /pliki PDF pozostają bezpiecznie zapisane i wymagają sprawdzenia ręcznego/);
  assert.doesNotMatch(copy, /Cloudflare Workers AI/);
  assert.doesNotMatch(copy, /(?:30|90) dni/);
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

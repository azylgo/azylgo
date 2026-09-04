import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("stable onboarding route is server protected in both directions", async () => {
  // The account-side gate now lives once in the shared cabinet layout, which
  // Next.js runs before every nested /konto page (including the index page),
  // instead of being duplicated inline in app/konto/page.tsx.
  const [onboarding, accountLayout] = await Promise.all([
    read("../app/onboarding/page.tsx"),
    read("../app/konto/layout.tsx"),
  ]);

  assert.match(onboarding, /export const dynamic = "force-dynamic"/);
  assert.match(onboarding, /if \(!user\) redirect\("\/logowanie\?returnTo=%2Fonboarding"\)/);
  assert.match(onboarding, /!user\.emailVerified/);
  assert.match(onboarding, /returnTo=%2Fonboarding/);
  assert.match(onboarding, /accountContext\.account\.roles\.length === 0/);
  assert.match(onboarding, /<AccountModeStep/);
  assert.match(onboarding, /accountContext\.account\.mode !== "self"\) redirect\("\/konto"\)/);
  assert.match(accountLayout, /accountContext\.account\.roles\.length === 0\) redirect\("\/onboarding"\)/);
  assert.match(accountLayout, /isIntakeR1SelfAccount\(accountContext\.account\)/);
  assert.match(onboarding, /initialState\.status === "documents"\) redirect\("\/konto"\)/);
  assert.match(accountLayout, /intake\.status !== "documents"\) redirect\("\/onboarding"\)/);

  await assert.rejects(
    () => read("../app/onboarding/loading.tsx"),
    (error) => error?.code === "ENOENT",
    "the protected onboarding segment must resolve its auth redirect before an HTML stream starts",
  );
});

test("protected case deep links cannot bypass account mode or self intake", async () => {
  const layout = await read("../app/sprawa/protected-layout.tsx");

  assert.match(layout, /const user = await getPortalUser\(\)/);
  assert.match(layout, /const accountContext = await ensureAccount\(user\)/);
  assert.match(
    layout,
    /accountContext\.account\.roles\.length === 0\) redirect\("\/onboarding"\)/,
  );
  assert.match(layout, /isIntakeR1SelfAccount\(accountContext\.account\)/);
  assert.match(layout, /getIntakeR1State\(user, accountContext\.account\)/);
  assert.match(layout, /intake\.status !== "documents"\) redirect\("\/onboarding"\)/);
});

test("first two questions are independent and old liberty drafts cannot skip procedure", async () => {
  const ui = await read("../app/konto/IntakeR1.tsx");
  const liberty = ui.match(/const LIBERTY_STEPS[\s\S]*?\];/)?.[0] ?? "";
  const detention = ui.match(/const DETENTION_STEPS[\s\S]*?\];/)?.[0] ?? "";
  assert.match(liberty, /"location",\s*"protection",\s*"housing"/);
  assert.match(detention, /"location",\s*"protection"/);
  assert.match(ui, /function resumeStep/);
  assert.match(ui, /!state\.input\.protectionAccepted/);
  assert.match(ui, /return "protection"/);
  assert.match(ui, /\{ value: "unknown", title: messages\.protection\.unknown \}/);
});

test("completion enters the cabinet through a fresh server request", async () => {
  const [route, ui] = await Promise.all([
    read("../app/onboarding/page.tsx"),
    read("../app/konto/IntakeR1.tsx"),
  ]);
  assert.match(route, /completionHref="\/konto"/);
  assert.match(ui, /if \(completionHref\) window\.location\.assign\(completionHref\)/);
  assert.ok(ui.indexOf("applyRemoteState(payload)") < ui.indexOf("window.location.assign(completionHref)"));
});

test("onboarding HTML is private and the 360 px header wraps", async () => {
  const [worker, page, css] = await Promise.all([
    read("../worker/index.ts"),
    read("../app/onboarding/page.tsx"),
    read("../app/onboarding/onboarding.module.css"),
  ]);
  const privatePaths = worker.match(/const PRIVATE_PATH_PREFIXES[\s\S]*?as const;/)?.[0] ?? "";
  assert.match(privatePaths, /"\/onboarding"/);
  assert.match(worker, /Cache-Control", "private, no-store, max-age=0"/);
  assert.match(page, /robots: \{ index: false, follow: false \}/);
  assert.match(page, /referrer: "no-referrer"/);
  assert.match(css, /@media \(max-width: 380px\)/);
  assert.match(css, /flex-wrap: wrap/);
});

test("release brief records keyboard, localization, privacy and resume contracts", async () => {
  const brief = await read("../docs/working-onboarding-v1.md");
  assert.match(brief, /360 px/);
  assert.match(brief, /keyboard focus/i);
  assert.match(brief, /13 supported locale/i);
  assert.match(brief, /RTL/);
  assert.match(brief, /encrypted/i);
  assert.match(brief, /old liberty order/i);
  assert.match(brief, /no-store/);
});

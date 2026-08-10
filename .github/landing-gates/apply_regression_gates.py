from pathlib import Path


rendered = Path("tests/rendered-html.test.mjs")
source = rendered.read_text(encoding="utf-8")
start_marker = 'test("renders V2 landing metadata", async () => {'
end_marker = 'test("marks authenticated surfaces as private and enables HSTS on HTTPS", async () => {'
start = source.index(start_marker)
end = source.index(end_marker, start)
replacement = r'''test("renders the complete localized product landing without a public case form", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("landing-product-test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("http://localhost/?lang=pl", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  assert.match(response.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("cross-origin-opener-policy"), "same-origin");

  const html = await response.text();
  assert.match(html, developmentPreviewMeta);
  assert.match(html, /<meta[^>]+name=["']azylgo-release["'][^>]+content=["']v1\.17\.5["']/i);
  assert.match(html, /href=["']#main-content["'][^>]*>Skip to main content</i);
  assert.match(html, /id=["']main-content["'][^>]+tabindex=["']-1["']/i);
  assert.match(html, /<title>AzylGo — Twoja sprawa w jednym miejscu<\/title>/i);
  assert.match(html, /Rozumiesz swoją sprawę\. Wiesz, co zrobić dalej\./i);
  assert.match(html, /AzylGo nie pomaga wjechać do Polski ani przekroczyć granicy\./i);
  assert.match(html, /DLA PRAWNIKÓW, PEŁNOMOCNIKÓW, FUNDACJI I ORGANIZACJI/i);
  assert.match(html, /href=["'][^"']*\/rejestracja\?lang=pl/i);
  assert.match(html, /href=["'][^"']*\/logowanie\?lang=pl/i);
  assert.doesNotMatch(html, /<form\b|type=["']email["']|name=["']email["']|<textarea\b|type=["']file["']/i);
  assert.doesNotMatch(html, /href=["'][^"']*\/navigator/i);
});

'''
rendered.write_text(source[:start] + replacement + source[end:], encoding="utf-8")

locale_test = Path("tests/landing-r1-locale.test.mjs")
locale_source = locale_test.read_text(encoding="utf-8")
addition = r'''

test("landing product content is keyed and is not rendered through a Polish-only branch", () => {
  const source = fs.readFileSync(new URL("../app/components/LandingR1.tsx", import.meta.url), "utf8");
  const page = fs.readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");

  assert.match(source, /landingR1Messages\(locale\)/);
  assert.doesNotMatch(source, /locale\s*===\s*["']pl["']/);
  assert.doesNotMatch(source, /getMessages\(["']pl["']\)/);
  assert.doesNotMatch(source, /legacyLanding/);
  assert.doesNotMatch(source, /type=["']email["']|name=["']email["']|type=["']file["']|<textarea\b/);
  for (const section of ["benefits", "how", "audience", "trust", "professionals", "finalCta"]) {
    assert.match(source, new RegExp(`landing\\.${section}`));
  }
  assert.match(page, /export async function generateMetadata/);
  assert.match(page, /landingR1Messages\(language\.locale\)/);
  assert.match(page, /redirect\(user \? "\/admin" : "\/logowanie\?returnTo=\/admin&lang=pl"\)/);
});
'''
if "landing product content is keyed and is not rendered through a Polish-only branch" in locale_source:
    raise SystemExit("Landing product source test already exists")
locale_test.write_text(locale_source.rstrip() + addition.rstrip() + "\n", encoding="utf-8")

Path(__file__).unlink()

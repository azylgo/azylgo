from pathlib import Path


path = Path("tests/rendered-html.test.mjs")
source = path.read_text(encoding="utf-8")
start_marker = 'test("renders V2 landing metadata", async () => {'
end_marker = 'test("marks authenticated surfaces as private and enables HSTS on HTTPS", async () => {'
start = source.index(start_marker)
end = source.index(end_marker, start)
replacement = r'''test("renders the visual-first localized landing without public case collection", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("landing-r4-test", `${process.pid}-${Date.now()}`);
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
  assert.match(html, /<title>AzylGo — mniej chaosu, jeden następny krok<\/title>/i);
  assert.match(html, /Powiedz, co się stało/i);
  assert.match(html, /Nie dostałem pieniędzy/i);
  assert.match(html, /DLA PRAWNIKÓW I FUNDACJI/i);
  assert.match(html, /Mniej chaosu\. Jeden następny krok\./i);
  assert.match(html, /href=["'][^"']*\/rejestracja\?lang=pl/i);
  assert.match(html, /href=["'][^"']*\/logowanie\?lang=pl/i);
  assert.doesNotMatch(html, /<form\b|<input\b|<textarea\b|type=["']file["']/i);
  assert.doesNotMatch(html, /Potwierdź adres, aby otworzyć konto|Utwórz konto AzylGo/i);
  assert.doesNotMatch(html, /href=["'][^"']*\/navigator/i);
});

'''
path.write_text(source[:start] + replacement + source[end:], encoding="utf-8")

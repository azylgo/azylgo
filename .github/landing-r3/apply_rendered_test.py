from pathlib import Path


path = Path("tests/rendered-html.test.mjs")
source = path.read_text(encoding="utf-8")
start_marker = 'test("renders V2 landing metadata", async () => {'
end_marker = 'test("marks authenticated surfaces as private and enables HSTS on HTTPS", async () => {'
start = source.index(start_marker)
end = source.index(end_marker, start)
replacement = r'''test("renders the R3 human product story without registration mechanics", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("landing-r3-test", `${process.pid}-${Date.now()}`);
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
  assert.match(html, /<title>AzylGo — zrozum swoją sprawę i następny krok<\/title>/i);
  assert.match(html, /Masz sprawę w Polsce i nie wiesz, co zrobić dalej\?/i);
  assert.match(html, /Dostałem pismo i nie rozumiem, czego urząd ode mnie chce\./i);
  assert.match(html, /Co mogę zrobić w detencji\?/i);
  assert.match(html, /ROZWIJAMY ODDZIELNY PANEL PROFESJONALNY/i);
  assert.match(html, /Klient łączy sprawę kodem lub przyjmuje zaproszenie/i);
  assert.match(html, /Automatyka zamiast powtarzalnej pracy/i);
  assert.match(html, /href=["'][^"']*\/rejestracja\?lang=pl/i);
  assert.match(html, /href=["'][^"']*\/logowanie\?lang=pl/i);
  assert.doesNotMatch(html, /<form\b|type=["']email["']|type=["']password["']|type=["']file["']|<textarea\b/i);
  assert.doesNotMatch(html, /Potwierdź adres|Confirm your e-mail|verification sent|hasło|password/i);
  assert.doesNotMatch(html, /href=["'][^"']*\/navigator/i);
});

'''
path.write_text(source[:start] + replacement + source[end:], encoding="utf-8")
Path(__file__).unlink()

import { env } from "cloudflare:workers";
import { getLifeToLawState } from "../../../../../../db/life-to-law";
import { createLifeToLawPdf, lifeToLawPdfTemplate } from "../../../../../../lib/life-to-law-pdf";
import { getPortalUser } from "../../../../../../lib/portal-auth";

export const dynamic = "force-dynamic";

function problem(code: string, status: number) {
  return new Response(JSON.stringify({ type: "about:blank", title: "Document generation failed", status, code }), {
    status,
    headers: { "cache-control": "private, no-store, max-age=0", "content-type": "application/problem+json; charset=utf-8", "x-content-type-options": "nosniff" },
  });
}

async function assetBytes(request: Request, path: string) {
  const response = await env.ASSETS.fetch(new Request(new URL(path, request.url)));
  if (!response.ok) throw new Error(`ASSET_NOT_FOUND:${path}`);
  return new Uint8Array(await response.arrayBuffer());
}

export async function GET(
  request: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  try {
    const user = await getPortalUser();
    if (!user) return problem("AUTH_REQUIRED", 401);
    const { sessionId } = await context.params;
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return problem("INVALID_SESSION", 400);
    const state = await getLifeToLawState(user);
    const session = state.sessions.find((item) => item.id === sessionId);
    if (!session) return problem("NOT_FOUND", 404);
    if (session.status === "questions") return problem("ANSWERS_INCOMPLETE", 409);
    const template = lifeToLawPdfTemplate(session);
    const [fontBytes, templateBytes] = await Promise.all([
      assetBytes(request, "/legal-forms/fonts/DejaVuSans.ttf"),
      template ? assetBytes(request, template.path) : Promise.resolve(undefined),
    ]);
    const bytes = await createLifeToLawPdf(session, { fontBytes, templateBytes });
    const body = new Uint8Array(bytes.byteLength);
    body.set(bytes);
    const filename = template?.filename ?? `${session.procedureId}-projekt-pisma.pdf`;
    return new Response(body.buffer, {
      status: 200,
      headers: {
        "cache-control": "private, no-store, max-age=0",
        "content-disposition": `attachment; filename="${filename}"`,
        "content-type": "application/pdf",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    console.error(JSON.stringify({ event: "life_to_law.document_failed", code: error instanceof Error ? error.message.split(":")[0] : "UNEXPECTED" }));
    return problem("DOCUMENT_UNAVAILABLE", 503);
  }
}

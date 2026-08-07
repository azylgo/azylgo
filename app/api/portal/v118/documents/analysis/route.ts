import { env } from "cloudflare:workers";
import { NextResponse } from "next/server";
import {
  failV118DocumentAnalysis,
  getV118DocumentForAnalysis,
  getV118WorkspaceState,
} from "../../../../../../db/v118";
import { completeV118DocumentAnalysisSafely } from "../../../../../../db/v118-document-analysis";
import {
  getV118DocumentSubject,
  suppressV118DocumentCandidatesForNonOwner,
} from "../../../../../../db/v118-subjects";
import { portalBucket, PortalActionError } from "../../../../../../db/portal";
import {
  analyzeDocumentWithAi,
  MAX_ANALYSIS_FILE_BYTES,
} from "../../../../../../lib/document-analysis";
import { getPortalUser } from "../../../../../../lib/portal-auth";
import { isV118Enabled } from "../../../../../../lib/v118-feature";

export const dynamic = "force-dynamic";

type AnalysisEnv = CloudflareEnv & { AI?: Ai };

function response(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "cache-control": "private, no-store, max-age=0" } });
}

function jsonError(message: string, status = 400) {
  return response({ error: message }, status);
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

function validId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(value);
}

export async function POST(request: Request) {
  if (!isV118Enabled()) return jsonError("Funkcja nie jest jeszcze włączona.", 404);
  if (!sameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return jsonError("Nieprawidłowy format żądania.", 415);
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > 4096) return jsonError("Żądanie jest zbyt duże.", 413);

  let documentId = "";
  let extractedObjectKey = "";
  let analysisPersisted = false;
  try {
    const payload: unknown = await request.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return jsonError("Nieprawidłowe dane.");
    const candidate = (payload as Record<string, unknown>).documentId;
    if (!validId(candidate)) return jsonError("Nieprawidłowy dokument.");
    documentId = candidate;
    const document = await getV118DocumentForAnalysis(user, documentId);
    if (document.sizeBytes <= 0 || document.sizeBytes > MAX_ANALYSIS_FILE_BYTES) {
      throw new PortalActionError("Dokument ma nieprawidłowy rozmiar.", 413);
    }
    const object = await portalBucket().get(document.objectKey);
    if (!object) throw new PortalActionError("Plik nie istnieje w prywatnym magazynie.", 404);
    const body = await object.arrayBuffer();
    if (body.byteLength !== document.sizeBytes || body.byteLength > MAX_ANALYSIS_FILE_BYTES) {
      throw new PortalActionError("Nie udało się bezpiecznie odczytać dokumentu.", 409);
    }
    const ai = (env as AnalysisEnv).AI;
    if (!ai) {
      await failV118DocumentAnalysis(user, documentId, true, "Analiza jest chwilowo niedostępna.");
      return jsonError("Analiza jest chwilowo niedostępna. Dokument został bezpiecznie zapisany.", 503);
    }
    const result = await analyzeDocumentWithAi(ai, {
      body,
      contentType: document.contentType,
      filename: document.originalFilename,
    });
    extractedObjectKey = `profile-analysis/${document.profileId}/${document.id}/ocr.md`;
    await portalBucket().put(extractedObjectKey, result.extractedText, {
      httpMetadata: { contentType: "text/markdown; charset=utf-8" },
      customMetadata: { profileId: document.profileId, documentId: document.id },
    });
    await completeV118DocumentAnalysisSafely(
      user,
      document.id,
      extractedObjectKey,
      result.analysis,
      result.provider,
    );
    analysisPersisted = true;

    try {
      const subject = await getV118DocumentSubject(user, document.id);
      await suppressV118DocumentCandidatesForNonOwner(user, document.id, subject.subjectType);
    } catch (boundaryError) {
      console.error(JSON.stringify({
        message: "v118.document_subject_boundary_refresh_failed",
        documentId: document.id,
        error: boundaryError instanceof Error ? boundaryError.message : String(boundaryError),
      }));
    }

    return response(await getV118WorkspaceState(user));
  } catch (error) {
    if (extractedObjectKey && !analysisPersisted) {
      try {
        await portalBucket().delete(extractedObjectKey);
      } catch {
        // A later retry overwrites the same private key; no document content is exposed.
      }
    }
    if (documentId && !analysisPersisted) {
      try {
        await failV118DocumentAnalysis(user, documentId, false, "Analiza nie powiodła się. Spróbuj ponownie lub poproś o sprawdzenie ręczne.");
      } catch {
        // The original safe response remains authoritative.
      }
    }
    if (analysisPersisted) {
      console.error(JSON.stringify({ message: "v118.document_analysis_refresh_failed", documentId }));
      return jsonError("Analiza została zapisana, ale nie udało się odświeżyć widoku. Odśwież stronę.", 503);
    }
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "v118.document_analysis_failed" }));
    return jsonError("Nie udało się przeanalizować dokumentu. Plik pozostał bezpiecznie zapisany.", 503);
  }
}

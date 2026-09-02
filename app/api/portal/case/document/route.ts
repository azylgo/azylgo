import { NextResponse } from "next/server";
import {
  caseDocumentRegistrationState,
  getCaseDocument,
  getPortalCase,
  portalBucket,
  PortalActionError,
  registerCaseDocument,
} from "../../../../../db/portal";
import { assertR1LegacyRouteAccess } from "../../../../../db/v118";
import { getPortalUser } from "../../../../../lib/portal-auth";
import { compensatePrivateUpload } from "../../../../../lib/private-upload-compensation";

export const dynamic = "force-dynamic";

const MAX_FILE_BYTES = 12 * 1024 * 1024;
const MAX_MULTIPART_BYTES = MAX_FILE_BYTES + 512 * 1024;
const DOCUMENT_CATEGORIES = new Set(["decision", "letter", "identity", "evidence", "medical", "other"]);

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

function text(value: FormDataEntryValue | null, maxLength: number) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLength);
}

function validId(value: string) {
  return /^[a-zA-Z0-9-]{8,64}$/.test(value);
}

function safeFilename(value: string) {
  const cleaned = value.normalize("NFKC").replace(/[\\/\u0000-\u001F\u007F]/g, "_").trim().slice(0, 160);
  return cleaned || "dokument";
}

function encodedFilename(value: string) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

function startsWith(bytes: Uint8Array, signature: readonly number[]) {
  return signature.every((value, index) => bytes[index] === value);
}

async function detectContentType(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes.slice(8), [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  return null;
}

async function digest(file: File) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  return `sha256:${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function safeFailure(error: unknown, operation: string) {
  if (error instanceof PortalActionError) return jsonError(error.message, error.status);
  console.error(JSON.stringify({ message: operation, code: "PORTAL_DOCUMENT_OPERATION_FAILED" }));
  return jsonError("Nie udało się obsłużyć dokumentu. Spróbuj ponownie później.", 503);
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) return jsonError("Nieprawidłowy format pliku.", 415);

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_BYTES) return jsonError("Plik jest większy niż 12 MB.", 413);

  let pendingUpload: { caseId: string; documentId: string; objectKey: string } | null = null;
  try {
    await assertR1LegacyRouteAccess(user);
    const formData = await request.formData();
    const caseId = text(formData.get("caseId"), 64);
    const category = text(formData.get("category"), 20);
    const note = text(formData.get("note"), 500);
    const requirementId = text(formData.get("requirementId"), 64);
    const file = formData.get("document");
    if (!validId(caseId)) return jsonError("Nieprawidłowy identyfikator sprawy.");
    if (!DOCUMENT_CATEGORIES.has(category)) return jsonError("Wybierz poprawny rodzaj dokumentu.");
    if (requirementId && !validId(requirementId)) return jsonError("Nieprawidłowa pozycja checklisty.");
    if (!(file instanceof File) || file.size === 0) return jsonError("Wybierz dokument do przesłania.");
    if (file.size > MAX_FILE_BYTES) return jsonError("Plik jest większy niż 12 MB.", 413);

    const contentType = await detectContentType(file);
    if (!contentType) return jsonError("Dozwolone są wyłącznie prawdziwe pliki PDF, JPG, PNG lub WEBP.", 415);

    const portalCase = await getPortalCase(user, caseId);
    const documentId = crypto.randomUUID();
    const objectKey = `case-documents/${portalCase.profileId}/${caseId}/${documentId}`;
    pendingUpload = { caseId, documentId, objectKey };
    const bucket = portalBucket();
    const fileDigest = await digest(file);
    const stored = await bucket.put(objectKey, file, {
      httpMetadata: { contentType },
      customMetadata: { caseId, profileId: portalCase.profileId, digest: fileDigest },
    });
    if (!stored?.version) throw new Error("CASE_DOCUMENT_R2_VERSION_MISSING");
    return NextResponse.json(await registerCaseDocument(user, caseId, {
      documentId,
      objectKey,
      originalFilename: safeFilename(file.name),
      contentType,
      sizeBytes: file.size,
      digest: fileDigest,
      objectVersion: stored.version,
      category,
      note,
      requirementId: requirementId || null,
    }));
  } catch (error) {
    if (pendingUpload) {
      await compensatePrivateUpload(
        () => caseDocumentRegistrationState(user, pendingUpload as NonNullable<typeof pendingUpload>),
        () => portalBucket().delete((pendingUpload as NonNullable<typeof pendingUpload>).objectKey),
      );
    }
    return safeFailure(error, "portal.case.document.upload");
  }
}

export async function GET(request: Request) {
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  const documentId = new URL(request.url).searchParams.get("documentId")?.slice(0, 64) ?? "";
  if (!validId(documentId)) return jsonError("Nieprawidłowy identyfikator dokumentu.");
  try {
    await assertR1LegacyRouteAccess(user);
    const document = await getCaseDocument(user, documentId);
    const object = await portalBucket().get(document.objectKey);
    if (!object) return jsonError("Plik nie istnieje w prywatnym magazynie.", 404);
    const filename = safeFilename(document.originalFilename);
    return new Response(object.body, {
      headers: {
        "content-type": document.contentType,
        "content-length": String(document.sizeBytes),
        "content-disposition": `attachment; filename="dokument"; filename*=UTF-8''${encodedFilename(filename)}`,
        "cache-control": "private, no-store, max-age=0",
        "content-security-policy": "default-src 'none'; sandbox",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return safeFailure(error, "portal.case.document.download");
  }
}

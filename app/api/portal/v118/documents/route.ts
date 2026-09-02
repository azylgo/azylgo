import { NextResponse } from "next/server";
import {
  getV118UploadTarget,
  getV118WorkspaceState,
} from "../../../../../db/v118";
import {
  registerV118ProfileDocumentAtomically,
  v118ProfileDocumentRegistrationState,
} from "../../../../../db/v118-upload";
import { portalBucket, PortalActionError } from "../../../../../db/portal";
import { getPortalUser } from "../../../../../lib/portal-auth";
import { compensatePrivateUpload } from "../../../../../lib/private-upload-compensation";
import { isV118Enabled } from "../../../../../lib/v118-feature";

export const dynamic = "force-dynamic";

const MAX_FILE_BYTES = 12 * 1024 * 1024;
const MAX_MULTIPART_BYTES = MAX_FILE_BYTES + 512 * 1024;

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

function text(value: FormDataEntryValue | null, maxLength: number) {
  return typeof value === "string"
    ? value.trim().replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLength)
    : "";
}

function validId(value: string) {
  return /^[a-zA-Z0-9-]{8,64}$/.test(value);
}

function safeFilename(value: string) {
  const normalized = value.normalize("NFKC").replace(/[\\/\u0000-\u001F\u007F]/g, "_").trim().slice(0, 160);
  return normalized || "dokument";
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

function hex(bytes: Uint8Array) {
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function digest(file: File) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())));
}

export async function POST(request: Request) {
  if (!isV118Enabled()) return jsonError("Funkcja nie jest jeszcze włączona.", 404);
  if (!sameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    return jsonError("Nieprawidłowy format pliku.", 415);
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_MULTIPART_BYTES) return jsonError("Jeden plik może mieć najwyżej 12 MB.", 413);

  let pendingUpload: { id: string; profileId: string; sessionId: string; objectKey: string } | null = null;
  try {
    const formData = await request.formData();
    const profileId = text(formData.get("profileId"), 64);
    const sessionId = text(formData.get("sessionId"), 64);
    const file = formData.get("document");
    if (!validId(profileId) || !validId(sessionId)) return jsonError("Nieprawidłowa sesja dokumentów.");
    if (!(file instanceof File) || file.size <= 0) return jsonError("Wybierz dokument lub zdjęcie.");
    if (file.size > MAX_FILE_BYTES) return jsonError("Jeden plik może mieć najwyżej 12 MB.", 413);

    const target = await getV118UploadTarget(user, profileId, sessionId);
    if (target.fileCount >= 100 || target.totalBytes + file.size > 500 * 1024 * 1024) {
      return jsonError("Ta sesja osiągnęła limit 100 plików lub 500 MB.", 413);
    }
    const contentType = await detectContentType(file);
    if (!contentType) return jsonError("Dozwolone są prawdziwe pliki PDF, JPG, PNG lub WEBP.", 415);
    const fileDigest = await digest(file);
    const documentId = crypto.randomUUID();
    const objectKey = `profile-inbox/${profileId}/${sessionId}/${documentId}`;
    pendingUpload = { id: documentId, profileId, sessionId, objectKey };
    const stored = await portalBucket().put(objectKey, file, {
      httpMetadata: { contentType },
      customMetadata: { profileId, sessionId, digest: fileDigest },
    });
    if (!stored?.version) throw new Error("V118_DOCUMENT_R2_VERSION_MISSING");
    const registered = await registerV118ProfileDocumentAtomically(user, {
      id: documentId,
      profileId,
      sessionId,
      objectKey,
      originalFilename: safeFilename(file.name),
      contentType,
      sizeBytes: file.size,
      digest: fileDigest,
      objectVersion: stored.version,
    });
    return response({
      state: await getV118WorkspaceState(user),
      uploaded: registered,
    });
  } catch (error) {
    if (pendingUpload) {
      await compensatePrivateUpload(
        () => v118ProfileDocumentRegistrationState(user, pendingUpload as NonNullable<typeof pendingUpload>),
        () => portalBucket().delete((pendingUpload as NonNullable<typeof pendingUpload>).objectKey),
      );
    }
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error(JSON.stringify({ message: "v118.document_upload_failed" }));
    return jsonError("Nie udało się zapisać dokumentu. Wcześniej dodane pliki pozostały bez zmian.", 503);
  }
}

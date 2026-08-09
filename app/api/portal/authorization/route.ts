import { NextResponse } from "next/server";
import {
  activateGrantWithDocument,
  ensureAccount,
  getDashboard,
  PortalActionError,
  portalBucket,
} from "../../../../db/portal";
import { assertR1LegacyRouteAccess } from "../../../../db/v118";
import { getPortalUser } from "../../../../lib/portal-auth";

export const dynamic = "force-dynamic";

const MAX_FILE_SIZE = 8 * 1024 * 1024;
const MAX_REQUEST_SIZE = MAX_FILE_SIZE + 256 * 1024;

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === "same-origin");
}

function detectedType(bytes: Uint8Array) {
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return "application/pdf";
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

function extensionFor(contentType: string) {
  if (contentType === "application/pdf") return "pdf";
  if (contentType === "image/jpeg") return "jpg";
  if (contentType === "image/png") return "png";
  return "webp";
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError("Odrzucono żądanie spoza AzylGo.", 403);
  const user = await getPortalUser();
  if (!user) return jsonError("Zaloguj się do AzylGo.", 401);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    return jsonError("Nieprawidłowy format dokumentu.", 415);
  }

  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_SIZE) {
    return jsonError("Plik może mieć maksymalnie 8 MB.", 413);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch (error) {
    console.error("portal.authorization.form_data", error);
    return jsonError("Nie udało się odczytać dokumentu.");
  }
  const grantId = String(formData.get("grantId") ?? "").trim().slice(0, 64);
  const file = formData.get("authorization");
  if (!grantId || !(file instanceof File)) return jsonError("Wybierz podpisane upoważnienie.");
  if (file.size < 1 || file.size > MAX_FILE_SIZE) return jsonError("Plik może mieć maksymalnie 8 MB.");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = detectedType(bytes);
  if (!contentType) return jsonError("Dozwolone są tylko PDF, JPG, PNG i WEBP.");

  let objectKey = "";
  let bucket: R2Bucket | null = null;
  let stored = false;

  try {
    await assertR1LegacyRouteAccess(user);
    const { account } = await ensureAccount(user);
    objectKey = `authorizations/${account.id}/${crypto.randomUUID()}.${extensionFor(contentType)}`;
    bucket = portalBucket();
    await bucket.put(objectKey, bytes, {
      httpMetadata: { contentType },
      customMetadata: { purpose: "signed-authorization" },
    });
    stored = true;
    await activateGrantWithDocument(user, grantId, {
      objectKey,
      originalFilename: file.name.replace(/[\u0000-\u001F\u007F]/g, "").slice(0, 180) || `upowaznienie.${extensionFor(contentType)}`,
      contentType,
      sizeBytes: file.size,
    });
    return NextResponse.json(await getDashboard(user));
  } catch (error) {
    if (stored && bucket && objectKey) {
      try {
        await bucket.delete(objectKey);
      } catch (cleanupError) {
        console.error("portal.authorization.cleanup", { objectKey, cleanupError });
      }
    }
    if (error instanceof PortalActionError) return jsonError(error.message, error.status);
    console.error("portal.authorization", error);
    return jsonError("Nie udało się bezpiecznie zapisać upoważnienia. Spróbuj ponownie później.", 503);
  }
}

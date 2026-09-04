export const OPAQUE_JOB_ID = /^[A-Za-z0-9_-]{16,96}$/;

export type OpaqueJobMessage = Readonly<{
  schemaVersion: 1;
  jobId: string;
}>;

export class InfraContractError extends Error {
  constructor(readonly code: "INVALID_REQUEST" | "PAYLOAD_TOO_LARGE") {
    super(code);
  }
}

export function parseOpaqueJobMessage(value: unknown): OpaqueJobMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new InfraContractError("INVALID_REQUEST");
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== 2
    || record.schemaVersion !== 1
    || typeof record.jobId !== "string"
    || !OPAQUE_JOB_ID.test(record.jobId)
  ) {
    throw new InfraContractError("INVALID_REQUEST");
  }
  return { schemaVersion: 1, jobId: record.jobId };
}

export async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new InfraContractError("INVALID_REQUEST");
  }
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (!Number.isSafeInteger(declared) || declared < 0 || declared > maxBytes) {
      throw new InfraContractError(declared > maxBytes ? "PAYLOAD_TOO_LARGE" : "INVALID_REQUEST");
    }
  }
  if (!request.body) throw new InfraContractError("INVALID_REQUEST");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new InfraContractError("PAYLOAD_TOO_LARGE");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new InfraContractError("INVALID_REQUEST");
  }
}

export const PRIVATE_JSON_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  "content-type": "application/json; charset=utf-8",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
} as const;

export function privateJson(code: string, status: number, extra: Record<string, boolean | number | string> = {}) {
  return new Response(JSON.stringify({ code, ...extra }), { status, headers: PRIVATE_JSON_HEADERS });
}

export async function cancelResponseBody(response: Response): Promise<void> {
  if (response.body) await response.body.cancel();
}

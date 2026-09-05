import { readBoundedJson } from "./contracts";

const TEAM_DOMAIN = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.cloudflareaccess\.com$/;
const ACCESS_AUD = /^[A-Za-z0-9_-]{20,128}$/;
const TOKEN_PART = /^[A-Za-z0-9_-]+$/;

type JwtHeader = { alg?: unknown; kid?: unknown; typ?: unknown };
type JwtPayload = {
  aud?: unknown;
  exp?: unknown;
  iat?: unknown;
  nbf?: unknown;
  iss?: unknown;
  sub?: unknown;
};

type Jwks = { keys?: unknown };

export type StaffAccessEnv = Readonly<{
  ACCESS_AUD: string;
  ACCESS_TEAM_DOMAIN: string;
}>;

function decodePart<T>(part: string): T {
  if (!TOKEN_PART.test(part) || part.length > 12_000) throw new Error("ACCESS_TOKEN_INVALID");
  const padded = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as T;
  } catch {
    throw new Error("ACCESS_TOKEN_INVALID");
  }
}

function decodeSignature(part: string): ArrayBuffer {
  if (!TOKEN_PART.test(part) || part.length > 2_048) throw new Error("ACCESS_TOKEN_INVALID");
  try {
    const padded = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes.buffer;
  } catch {
    throw new Error("ACCESS_TOKEN_INVALID");
  }
}

function audienceIncludes(value: unknown, expected: string): boolean {
  return value === expected || (Array.isArray(value) && value.length <= 4 && value.includes(expected));
}

async function loadJwk(teamDomain: string, kid: string): Promise<JsonWebKey> {
  const response = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`, {
    headers: { accept: "application/json" },
    redirect: "manual",
  });
  if (!response.ok) {
    if (response.body) await response.body.cancel();
    throw new Error("ACCESS_JWKS_UNAVAILABLE");
  }
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > 128_000) {
    if (response.body) await response.body.cancel();
    throw new Error("ACCESS_JWKS_INVALID");
  }
  if (!response.body) throw new Error("ACCESS_JWKS_INVALID");
  const jwks = await readBoundedJson(new Request("https://access-jwks.internal/result", {
    method: "POST",
    headers: { "content-type": response.headers.get("content-type") ?? "" },
    body: response.body,
  }), 128_000) as Jwks;
  if (!Array.isArray(jwks.keys) || jwks.keys.length > 16) throw new Error("ACCESS_JWKS_INVALID");
  const key = jwks.keys.find((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return false;
    const record = candidate as Record<string, unknown>;
    return record.kid === kid && record.kty === "RSA" && record.use === "sig";
  });
  if (!key) throw new Error("ACCESS_KEY_NOT_FOUND");
  return key as JsonWebKey;
}

export async function verifyStaffAccess(request: Request, env: StaffAccessEnv): Promise<string> {
  if (!TEAM_DOMAIN.test(env.ACCESS_TEAM_DOMAIN) || !ACCESS_AUD.test(env.ACCESS_AUD)) {
    throw new Error("ACCESS_CONFIG_INVALID");
  }
  const token = request.headers.get("cf-access-jwt-assertion") ?? "";
  if (token.length < 64 || token.length > 20_000) throw new Error("ACCESS_TOKEN_INVALID");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("ACCESS_TOKEN_INVALID");
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodePart<JwtHeader>(encodedHeader);
  const payload = decodePart<JwtPayload>(encodedPayload);
  if (header.alg !== "RS256" || typeof header.kid !== "string" || header.kid.length > 256) {
    throw new Error("ACCESS_TOKEN_INVALID");
  }
  const now = Math.floor(Date.now() / 1_000);
  if (
    payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`
    || !audienceIncludes(payload.aud, env.ACCESS_AUD)
    || typeof payload.sub !== "string"
    || payload.sub.length < 8
    || payload.sub.length > 256
    || typeof payload.exp !== "number"
    || payload.exp < now - 30
    || payload.exp > now + 86_400
    || typeof payload.iat !== "number"
    || payload.iat > now + 30
    || (payload.nbf !== undefined && (typeof payload.nbf !== "number" || payload.nbf > now + 30))
  ) {
    throw new Error("ACCESS_TOKEN_INVALID");
  }
  const jwk = await loadJwk(env.ACCESS_TEAM_DOMAIN, header.kid);
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    decodeSignature(encodedSignature),
    new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
  );
  if (!valid) throw new Error("ACCESS_TOKEN_INVALID");
  return payload.sub;
}

export function withTrustedStaffIdentity(request: Request, subject: string): Request {
  const headers = new Headers(request.headers);
  for (const name of [...headers.keys()]) {
    const lower = name.toLowerCase();
    if (lower.startsWith("cf-access-") || lower.startsWith("x-azylgo-staff-")) headers.delete(name);
  }
  headers.set("x-azylgo-staff-subject", subject);
  return new Request(request, { headers });
}

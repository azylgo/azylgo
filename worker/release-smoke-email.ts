import { AZYLGO_RELEASE } from "../lib/release";
import {
  openReleaseSmokeAction,
  RELEASE_SMOKE_ACTION_HEADER,
  RELEASE_SMOKE_IDENTITY_HEADER,
  verifyReleaseSmokeIdentity,
} from "../lib/release-smoke-protocol";

const CANONICAL_ORIGIN = "https://azylgo.pl";
const CANONICAL_ENVELOPE_SENDER = "no-reply@auth.azylgo.pl";
const CANONICAL_VERIFICATION_CALLBACK = "/potwierdz-email?lang=pl&returnTo=%2Fonboarding&verified=1";
const MAX_ROUTED_MESSAGE_BYTES = 512 * 1024;

type ReleaseSmokeEmailEnv = {
  BUCKET?: R2Bucket;
  AZYLGO_BUILD_SHA?: string;
  AZYLGO_RELEASE_SMOKE_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APPLE_CLIENT_ID?: string;
  APPLE_CLIENT_SECRET?: string;
};

function reject(message: ForwardableEmailMessage) {
  message.setReject("Release smoke message rejected.");
}

function validEnvelopeSender(value: string) {
  return typeof value === "string"
    && value.length <= 254
    && !/[\r\n\u0000]/.test(value)
    && value.trim().toLowerCase() === CANONICAL_ENVELOPE_SENDER;
}

function validateVerificationAction(value: string) {
  let action: URL;
  try {
    action = new URL(value);
  } catch {
    throw new Error("RELEASE_SMOKE_ACTION_INVALID");
  }
  const actionKeys = [...action.searchParams.keys()];
  const actionToken = action.searchParams.getAll("token");
  const actionCallbacks = action.searchParams.getAll("callbackURL");
  if (
    action.origin !== CANONICAL_ORIGIN
    || action.pathname !== "/api/auth/verify-email"
    || action.username
    || action.password
    || action.hash
    || action.href.length > 4_096
    || actionKeys.length !== 2
    || actionKeys.some((key) => key !== "token" && key !== "callbackURL")
    || actionToken.length !== 1
    || actionToken[0].length < 16
    || actionToken[0].length > 2_048
    || actionCallbacks.length !== 1
  ) {
    throw new Error("RELEASE_SMOKE_ACTION_INVALID");
  }
  const callbackValue = actionCallbacks[0];
  if (callbackValue !== CANONICAL_VERIFICATION_CALLBACK) {
    throw new Error("RELEASE_SMOKE_ACTION_INVALID");
  }
  const callback = new URL(callbackValue, CANONICAL_ORIGIN);
  const callbackKeys = [...callback.searchParams.keys()];
  if (
    callback.origin !== CANONICAL_ORIGIN
    || callback.pathname !== "/potwierdz-email"
    || callback.username
    || callback.password
    || callback.hash
    || callbackKeys.length !== 3
    || callbackKeys.some((key) => !["lang", "returnTo", "verified"].includes(key))
    || callback.searchParams.getAll("lang").length !== 1
    || callback.searchParams.get("lang") !== "pl"
    || callback.searchParams.getAll("returnTo").length !== 1
    || callback.searchParams.get("returnTo") !== "/onboarding"
    || callback.searchParams.getAll("verified").length !== 1
    || callback.searchParams.get("verified") !== "1"
  ) {
    throw new Error("RELEASE_SMOKE_ACTION_INVALID");
  }
}

async function boundedOAuthError(response: Response) {
  const declared = Number(response.headers.get("content-length") || "0");
  if (Number.isFinite(declared) && declared > 4_096) {
    await response.body?.cancel();
    throw new Error("RELEASE_SMOKE_OAUTH_PROBE_INVALID");
  }
  if (!response.body) throw new Error("RELEASE_SMOKE_OAUTH_PROBE_INVALID");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4_096) {
      await reader.cancel();
      throw new Error("RELEASE_SMOKE_OAUTH_PROBE_INVALID");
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
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    const error = Reflect.get(payload, "error");
    return typeof error === "string" ? error : null;
  } catch {
    throw new Error("RELEASE_SMOKE_OAUTH_PROBE_INVALID");
  }
}

async function probeOAuthCredential({
  fetchImpl,
  endpoint,
  clientId,
  clientSecret,
  redirectUri,
}: {
  fetchImpl: typeof globalThis.fetch;
  endpoint: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri: string;
}) {
  const exactClientId = clientId?.trim() ?? "";
  const exactClientSecret = clientSecret?.trim() ?? "";
  if (!exactClientId || !exactClientSecret) {
    throw new Error("RELEASE_SMOKE_OAUTH_CREDENTIAL_MISSING");
  }
  const body = new URLSearchParams({
    client_id: exactClientId,
    client_secret: exactClientSecret,
    code: "azylgo-release-smoke-deliberately-invalid-code",
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
  });
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status !== 400 || await boundedOAuthError(response) !== "invalid_grant") {
    throw new Error("RELEASE_SMOKE_OAUTH_CREDENTIAL_INVALID");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(exactClientId));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function probeOAuthCredentials(
  env: ReleaseSmokeEmailEnv,
  fetchImpl: typeof globalThis.fetch,
) {
  const googleClientIdSha256 = await probeOAuthCredential({
    fetchImpl,
    endpoint: "https://oauth2.googleapis.com/token",
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: `${CANONICAL_ORIGIN}/api/auth/callback/google`,
  });
  const appleClientIdSha256 = await probeOAuthCredential({
    fetchImpl,
    endpoint: "https://appleid.apple.com/auth/token",
    clientId: env.APPLE_CLIENT_ID,
    clientSecret: env.APPLE_CLIENT_SECRET,
    redirectUri: `${CANONICAL_ORIGIN}/api/auth/callback/apple`,
  });
  return {
    credentials: {
      google: "valid-client-invalid-grant",
      apple: "valid-client-invalid-grant",
    },
    clientIdSha256: {
      google: googleClientIdSha256,
      apple: appleClientIdSha256,
    },
  } as const;
}

export async function handleReleaseSmokeEmail(
  message: ForwardableEmailMessage,
  env: ReleaseSmokeEmailEnv,
  {
    now = new Date(),
    fetchImpl = globalThis.fetch,
  }: { now?: Date; fetchImpl?: typeof globalThis.fetch } = {},
) {
  const secret = env.AZYLGO_RELEASE_SMOKE_SECRET;
  const buildSha = String(env.AZYLGO_BUILD_SHA || "").trim().toLowerCase();
  const identityHeader = message.headers.get(RELEASE_SMOKE_IDENTITY_HEADER);
  const actionHeader = message.headers.get(RELEASE_SMOKE_ACTION_HEADER);
  if (
    !secret
    || !identityHeader
    || !actionHeader
    || !env.BUCKET
    || !validEnvelopeSender(message.from)
    || !Number.isFinite(message.rawSize)
    || message.rawSize < 1
    || message.rawSize > MAX_ROUTED_MESSAGE_BYTES
  ) {
    reject(message);
    return;
  }

  let verified: Awaited<ReturnType<typeof verifyReleaseSmokeIdentity>>;
  try {
    verified = await verifyReleaseSmokeIdentity({
      secret,
      email: message.to,
      buildSha,
      now,
    });
    if (identityHeader !== verified.identity) {
      throw new Error("RELEASE_SMOKE_IDENTITY_INVALID");
    }
    validateVerificationAction(await openReleaseSmokeAction({
      secret,
      identity: verified.identity,
      header: actionHeader,
    }));
  } catch {
    reject(message);
    return;
  }

  let oauthCredentials: Awaited<ReturnType<typeof probeOAuthCredentials>>;
  try {
    oauthCredentials = await probeOAuthCredentials(env, fetchImpl);
  } catch {
    reject(message);
    return;
  }

  const capture = {
    schemaVersion: 1,
    kind: "azylgo-live-release-email-capture",
    release: AZYLGO_RELEASE,
    buildSha,
    identity: verified.identity,
    actionHeader,
    receivedAt: now.toISOString(),
    transport: "cloudflare-email-routing",
    oauthCredentials: oauthCredentials.credentials,
    oauthClientIdSha256: oauthCredentials.clientIdSha256,
  } as const;
  try {
    await env.BUCKET.put(
      verified.evidenceKey,
      JSON.stringify(capture),
      {
        httpMetadata: {
          contentType: "application/json; charset=utf-8",
          cacheControl: "no-store",
        },
        customMetadata: {
          kind: "release-smoke-capture",
          build: buildSha,
        },
        onlyIf: { etagDoesNotMatch: "*" },
      },
    );
  } catch {
    throw new Error("RELEASE_SMOKE_CAPTURE_WRITE_FAILED");
  }
}

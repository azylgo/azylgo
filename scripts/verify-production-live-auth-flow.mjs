import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { appendFile, chmod, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeIP } from "@better-auth/core/utils/ip";

import {
  createReleaseSmokeIdentity,
  openReleaseSmokeAction,
  verifyReleaseSmokeIdentity,
} from "../lib/release-smoke-protocol.ts";

export const LIVE_AUTH_ORIGIN = "https://azylgo.pl";
export const LIVE_AUTH_CALLBACK = "/potwierdz-email?lang=pl&returnTo=%2Fonboarding&verified=1";
export const LIVE_AUTH_STATE_KIND = "azylgo-production-live-auth-private-state";
export const LIVE_AUTH_EVIDENCE_KIND = "azylgo-production-live-auth-flow-smoke";
export const LIVE_AUTH_CLEANUP_EVIDENCE_KIND = "azylgo-production-live-auth-cleanup";
export const LIVE_AUTH_CAPTURE_KIND = "azylgo-live-release-email-capture";

export const LIVE_AUTH_CHECKS = Object.freeze([
  "signup-accepted",
  "cloudflare-email-routing-captured",
  "google-oauth-credentials-valid-client-invalid-grant",
  "canonical-verification-action-decrypted",
  "verification-created-session",
  "verification-session-bound-to-synthetic-account",
  "confirmation-redirected-to-onboarding",
  "mandatory-account-mode-rendered",
  "empty-role-cabinet-redirected-to-onboarding",
  "unconfigured-intake-blocked-server-side",
  "google-oauth-start-url-validated",
  "apple-oauth-start-rejected",
]);

const MAX_JSON_BYTES = 64 * 1024;
const MAX_HTML_BYTES = 1_500_000;
const TIMEOUT_MS = 25_000;
const RELEASE_SMOKE_TTL_SECONDS = 5 * 60;
const LATE_WRITE_CLOCK_SKEW_MS = 60_000;
const LATE_WRITE_HANDLER_DRAIN_MS = 30_000;
const CHILD_TIMEOUT_MS = 60_000;
const INITIAL_CAPTURE_ATTEMPTS = 15;
const RETRIED_CAPTURE_ATTEMPTS = 45;
const INITIAL_DELIVERY_WINDOW_MS = 120_000;
const RETRY_DELIVERY_WINDOW_MS = 45_000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function assertIdentityDeliveryWindow(state, currentTime, minimumRemainingMs) {
  const observedAt = currentTime();
  const observedAtMs = observedAt instanceof Date ? observedAt.getTime() : Number.NaN;
  const expiresAt = Date.parse(state?.expiresAt);
  invariant(Number.isFinite(observedAtMs), "The live auth clock returned an invalid timestamp.");
  invariant(
    Number.isFinite(expiresAt) && expiresAt - observedAtMs >= minimumRemainingMs,
    "The live auth identity has insufficient time remaining for e-mail delivery.",
  );
}

function normalizeBuildSha(value) {
  const result = String(value || "").trim().toLowerCase();
  invariant(/^[a-f0-9]{40}$/.test(result), "The live auth build SHA is invalid.");
  return result;
}

function normalizeSecret(value) {
  const result = String(value || "");
  invariant(result.length >= 32 && result.length <= 512 && !/[\r\n\0]/.test(result), "The live auth secret is invalid.");
  return result;
}

function insideRunnerTemp(value, environment, label) {
  const root = resolve(String(environment.RUNNER_TEMP || ""));
  const candidate = resolve(String(value || ""));
  invariant(isAbsolute(root) && isAbsolute(candidate), `${label} must be absolute.`);
  invariant(candidate.startsWith(root + sep), `${label} must stay inside RUNNER_TEMP.`);
  return candidate;
}

function statePath(environment = process.env) {
  return insideRunnerTemp(
    environment.AZYLGO_RELEASE_SMOKE_STATE_PATH
      || `${environment.RUNNER_TEMP}/azylgo-release-private/live-auth.json`,
    environment,
    "The live auth state path",
  );
}

function evidencePath(kind, environment = process.env) {
  const explicit = kind === "flow"
    ? environment.AZYLGO_LIVE_AUTH_SMOKE_EVIDENCE_PATH
    : environment.AZYLGO_LIVE_AUTH_CLEANUP_EVIDENCE_PATH;
  return insideRunnerTemp(
    explicit || `${environment.RUNNER_TEMP}/azylgo-release-evidence/live-auth-${kind}.json`,
    environment,
    "The live auth evidence path",
  );
}

async function boundedText(response, maxBytes) {
  const declared = Number(response.headers.get("content-length") || "0");
  invariant(!Number.isFinite(declared) || declared <= maxBytes, "The live auth response is oversized.");
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let value = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      invariant(bytes <= maxBytes, "The live auth response is oversized.");
      value += decoder.decode(chunk.value, { stream: true });
    }
    return value + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

async function boundedJson(response, maxBytes = MAX_JSON_BYTES) {
  invariant(/application\/(?:json|problem\+json)/i.test(response.headers.get("content-type") || ""), "The live auth response is not JSON.");
  try {
    return JSON.parse(await boundedText(response, maxBytes));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("The live auth response has invalid JSON.");
    throw error;
  }
}

function headers({ json = false, cookie, navigation } = {}) {
  const navigationHeaders = navigation ? {
    "sec-fetch-dest": "document",
    "sec-fetch-mode": "navigate",
    "sec-fetch-site": navigation,
    "upgrade-insecure-requests": "1",
  } : {
    origin: LIVE_AUTH_ORIGIN,
    "sec-fetch-site": "same-origin",
  };
  return {
    accept: json ? "application/json" : "text/html,application/xhtml+xml",
    "accept-language": "pl-PL,pl;q=0.9",
    "cache-control": "no-cache",
    "user-agent": "AzylGo production live auth release verifier",
    ...navigationHeaders,
    ...(json ? { "content-type": "application/json" } : {}),
    ...(cookie ? { cookie } : {}),
  };
}

async function liveFetch(fetchImpl, path, init = {}, timeoutMs = TIMEOUT_MS) {
  const url = new URL(path, LIVE_AUTH_ORIGIN);
  invariant(url.origin === LIVE_AUTH_ORIGIN, "The live auth request escaped the canonical origin.");
  return fetchImpl(url, {
    redirect: "manual",
    cache: "no-store",
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

function exactSecureCookie(response, cookieName, sameSite) {
  const values = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") || ""];
  invariant(values.length <= 8 && values.every((value) => value.length <= 8_192), "The auth cookie headers are oversized.");
  const exactName = `__Secure-azylgo.${cookieName}`;
  const matching = values.filter((value) => value.toLowerCase().startsWith(`${exactName.toLowerCase()}=`));
  invariant(matching.length === 1, `Auth did not create one production ${cookieName} cookie.`);
  const value = matching[0];
  const attributes = value.split(";").slice(1).map((part) => part.trim().toLowerCase());
  invariant(
    attributes.includes("path=/")
      && attributes.includes("httponly")
      && attributes.includes("secure")
      && attributes.includes(`samesite=${sameSite}`)
      && !attributes.some((attribute) => attribute.startsWith("domain=")),
    `The production AzylGo ${cookieName} cookie attributes are unsafe.`,
  );
  const pair = value.split(";", 1)[0];
  const separator = pair.indexOf("=");
  const cookieValue = separator >= 0 ? pair.slice(separator + 1) : "";
  invariant(
    pair.slice(0, separator).toLowerCase() === exactName.toLowerCase()
      && cookieValue.length > 0
      && cookieValue.length <= 4_096
      && !/[,;\s\u0000-\u001F\u007F]/.test(cookieValue),
    `The production AzylGo ${cookieName} cookie is malformed.`,
  );
  return pair;
}

function sessionCookie(response) {
  return exactSecureCookie(response, "session_token", "lax");
}

export function assertOAuthStateCookie(response) {
  exactSecureCookie(response, "state", "lax");
}

export function assertSyntheticSession(payload, email) {
  invariant(
    payload?.user?.email?.toLowerCase() === String(email || "").toLowerCase()
      && payload?.user?.emailVerified === true
      && typeof payload?.session?.id === "string"
      && payload.session.id.length >= 16,
    "The verification session is not bound to the synthetic account.",
  );
  return true;
}

function exactRedirect(response, expected, label) {
  invariant(REDIRECTS.has(response.status), `${label} returned HTTP ${response.status}.`);
  const location = response.headers.get("location");
  invariant(location && location.length <= 4_096, `${label} omitted a safe Location header.`);
  const destination = new URL(location, LIVE_AUTH_ORIGIN);
  invariant(destination.origin === LIVE_AUTH_ORIGIN, `${label} escaped the canonical origin.`);
  invariant(destination.pathname + destination.search === expected, `${label} returned an unexpected destination.`);
}

function verificationAction(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The verification action URL is invalid.");
  }
  const tokens = url.searchParams.getAll("token");
  const callbacks = url.searchParams.getAll("callbackURL");
  invariant(
    url.origin === LIVE_AUTH_ORIGIN
      && url.pathname === "/api/auth/verify-email"
      && !url.username
      && !url.password
      && !url.hash
      && url.href.length <= 4_096,
    "The verification action is not canonical.",
  );
  invariant(callbacks.length === 1 && callbacks[0] === LIVE_AUTH_CALLBACK, "The verification callback is invalid.");
  invariant(tokens.length === 1 && tokens[0].length >= 16 && tokens[0].length <= 2_048, "The verification token is missing.");
  invariant([...url.searchParams.keys()].length === 2 && [...url.searchParams.keys()].every((key) => key === "token" || key === "callbackURL"), "The verification action has unexpected parameters.");
  return url;
}

function captureAction(capture, state) {
  invariant(capture?.schemaVersion === 1 && capture?.kind === LIVE_AUTH_CAPTURE_KIND, "The routed e-mail capture schema is invalid.");
  invariant(capture?.release === "v1" && capture?.buildSha === state.buildSha, "The routed e-mail release identity is invalid.");
  invariant(capture?.identity === state.identity && capture?.transport === "cloudflare-email-routing", "The routed e-mail identity is invalid.");
  invariant(
    JSON.stringify(Object.keys(capture?.oauthCredentials || {}).sort()) === JSON.stringify(["google"])
      && JSON.stringify(Object.keys(capture?.oauthClientIdSha256 || {}).sort()) === JSON.stringify(["google"]),
    "The routed e-mail OAuth provider evidence is not exactly Google-only.",
  );
  invariant(capture?.oauthCredentials?.google === "valid-client-invalid-grant", "The Google OAuth client probe failed.");
  invariant(/^[a-f0-9]{64}$/.test(capture?.oauthClientIdSha256?.google || ""), "The Google OAuth client binding is invalid.");
  invariant(typeof capture?.actionHeader === "string" && capture.actionHeader.length <= 2_048, "The routed e-mail action envelope is invalid.");
  const receivedAt = Date.parse(capture.receivedAt);
  const expiresAt = Date.parse(state.expiresAt);
  invariant(
    Number.isFinite(receivedAt)
      && Number.isFinite(expiresAt)
      && receivedAt >= Date.parse(state.createdAt) - 60_000
      && receivedAt <= expiresAt
      && receivedAt <= Date.now() + 120_000,
    "The routed e-mail timestamp is invalid.",
  );
  return {
    actionHeader: capture.actionHeader,
    oauthClientIdSha256: capture.oauthClientIdSha256,
  };
}

function oneParam(url, key) {
  const values = url.searchParams.getAll(key);
  invariant(values.length === 1 && values[0], `OAuth ${key} is missing or duplicated.`);
  return values[0];
}

export function assertSocialStartUrl(provider, value, expectedClientIdSha256) {
  invariant(provider === "google", "The OAuth provider is invalid.");
  invariant(typeof value === "string" && value.length <= 4_096, `${provider} OAuth URL is invalid.`);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${provider} OAuth URL is malformed.`);
  }
  invariant(url.protocol === "https:" && url.hostname === "accounts.google.com" && url.pathname === "/o/oauth2/v2/auth", "Google OAuth destination is invalid.");
  invariant(!url.username && !url.password && !url.hash, `${provider} OAuth authority is unsafe.`);
  invariant(oneParam(url, "redirect_uri") === `${LIVE_AUTH_ORIGIN}/api/auth/callback/google`, "Google OAuth callback is invalid.");
  invariant(oneParam(url, "response_type").split(/\s+/).includes("code"), `${provider} OAuth response type is invalid.`);
  const clientId = oneParam(url, "client_id");
  invariant(clientId.length <= 512 && oneParam(url, "state").length >= 16, `${provider} OAuth client or state is invalid.`);
  invariant(
    /^[a-f0-9]{64}$/.test(expectedClientIdSha256 || "")
      && createHash("sha256").update(clientId, "utf8").digest("hex") === expectedClientIdSha256,
    `${provider} OAuth start URL is not bound to the probed client.`,
  );
  const scope = new Set(oneParam(url, "scope").split(/\s+/));
  invariant(scope.has("openid") && scope.has("email"), `${provider} OAuth scopes are incomplete.`);
  invariant(oneParam(url, "code_challenge_method") === "S256" && oneParam(url, "code_challenge").length >= 43, "Google OAuth PKCE is invalid.");
  return true;
}

async function socialStart(fetchImpl, provider, marker, expectedClientIdSha256, recordState, timeoutMs) {
  const startedAt = new Date().toISOString();
  await recordState(provider, null, startedAt);
  const response = await liveFetch(fetchImpl, "/api/auth/sign-in/social", {
    method: "POST",
    headers: headers({ json: true }),
    body: JSON.stringify({
      provider,
      callbackURL: "/onboarding",
      newUserCallbackURL: "/onboarding",
      errorCallbackURL: "/rejestracja?lang=pl&returnTo=%2Fonboarding&oauthError=1",
      disableRedirect: true,
      requestSignUp: true,
      additionalData: {
        azylgoReleaseSmoke: marker,
        azylgoReleaseSmokeProvider: provider,
      },
    }),
  }, timeoutMs);
  const payload = await boundedJson(response, 8_192);
  invariant(response.status === 200, `${provider} OAuth start returned HTTP ${response.status}.`);
  assertOAuthStateCookie(response);
  let oauthUrl;
  try {
    oauthUrl = new URL(payload?.url);
  } catch {
    throw new Error(`${provider} OAuth URL is malformed.`);
  }
  const oauthState = oauthUrl.searchParams.get("state") || "";
  invariant(/^[A-Za-z0-9_-]{16,256}$/.test(oauthState), `${provider} OAuth state is invalid.`);
  await recordState(provider, oauthState, startedAt);
  assertSocialStartUrl(provider, payload?.url, expectedClientIdSha256);
}

async function rejectedAppleSocialStart(fetchImpl, timeoutMs) {
  const response = await liveFetch(fetchImpl, "/api/auth/sign-in/social", {
    method: "POST",
    headers: headers({ json: true }),
    body: JSON.stringify({
      provider: "apple",
      callbackURL: "/onboarding",
      newUserCallbackURL: "/onboarding",
      errorCallbackURL: "/rejestracja?lang=pl&returnTo=%2Fonboarding&oauthError=1",
      disableRedirect: true,
      requestSignUp: true,
    }),
  }, timeoutMs);
  const payload = await boundedJson(response, 8_192);
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") || ""];
  invariant(
    response.status === 400
      && payload?.code === "AUTH_REQUEST_REJECTED"
      && !payload?.url
      && !response.headers.get("location")
      && cookies.every((value) => !value),
    "Apple OAuth start was not rejected safely.",
  );
}

function flowEvidence(buildSha) {
  return {
    schemaVersion: 1,
    kind: LIVE_AUTH_EVIDENCE_KIND,
    result: "pass",
    release: "v1",
    buildSha,
    origin: LIVE_AUTH_ORIGIN,
    scope: "live-production-auth-email-verification-onboarding",
    emailTransport: "cloudflare-email-sending-and-routing",
    checks: [...LIVE_AUTH_CHECKS],
    oauthProviders: {
      google: {
        credentials: "valid-client-invalid-grant",
        startUrl: "validated",
        userConsentFlow: "not-invoked",
      },
    },
    productionBoundary: {
      syntheticAccountCreated: true,
      syntheticAccountCleanupRequired: true,
      actualCloudflareEmailSendingUsed: true,
      actualCloudflareEmailRoutingUsed: true,
      providerNavigationFollowed: false,
      userConsentFlowInvoked: false,
      sensitiveValuesRecorded: false,
      responseBodiesRecorded: false,
    },
  };
}

export function assertProductionLiveAuthEvidence(evidence, { buildSha, release = "v1" } = {}) {
  const expectedSha = normalizeBuildSha(buildSha);
  invariant(evidence?.schemaVersion === 1 && evidence?.kind === LIVE_AUTH_EVIDENCE_KIND, "Live auth evidence schema is invalid.");
  invariant(evidence?.result === "pass" && evidence?.release === release, "Live auth evidence release did not pass.");
  invariant(evidence?.buildSha === expectedSha && evidence?.origin === LIVE_AUTH_ORIGIN, "Live auth evidence identity is invalid.");
  invariant(JSON.stringify(evidence?.checks) === JSON.stringify(LIVE_AUTH_CHECKS), "Live auth evidence checks are incomplete.");
  invariant(
    JSON.stringify(Object.keys(evidence?.oauthProviders || {}).sort()) === JSON.stringify(["google"]),
    "Live auth evidence provider set is not exactly Google-only.",
  );
  invariant(evidence?.oauthProviders?.google?.credentials === "valid-client-invalid-grant", "Google credential evidence is invalid.");
  invariant(evidence?.oauthProviders?.google?.startUrl === "validated", "Google start evidence is invalid.");
  invariant(evidence?.oauthProviders?.google?.userConsentFlow === "not-invoked", "Google consent boundary is invalid.");
  const boundary = evidence?.productionBoundary;
  invariant(boundary?.syntheticAccountCreated === true && boundary?.syntheticAccountCleanupRequired === true, "Live auth account boundary is invalid.");
  invariant(boundary?.actualCloudflareEmailSendingUsed === true && boundary?.actualCloudflareEmailRoutingUsed === true, "Live auth e-mail boundary is invalid.");
  invariant(boundary?.providerNavigationFollowed === false && boundary?.userConsentFlowInvoked === false, "Live auth provider boundary is invalid.");
  invariant(boundary?.sensitiveValuesRecorded === false && boundary?.responseBodiesRecorded === false, "Live auth evidence contains sensitive data.");
  invariant(!/@|actionHeader|cookie|password|token["':=]/i.test(JSON.stringify(evidence)), "Live auth evidence contains a forbidden value.");
  return true;
}

export async function verifyProductionLiveAuthFlow({
  state,
  secret,
  readCapture,
  fetchImpl = fetch,
  persistState = async () => {},
  persistSession = async () => {},
  now = new Date(),
  currentTime = () => new Date(),
  timeoutMs = TIMEOUT_MS,
}) {
  invariant(state?.schemaVersion === 1 && state?.kind === LIVE_AUTH_STATE_KIND, "The live auth private state is invalid.");
  const buildSha = normalizeBuildSha(state.buildSha);
  const verified = await verifyReleaseSmokeIdentity({
    secret: normalizeSecret(secret),
    email: state.email,
    buildSha,
    now,
  });
  invariant(verified.identity === state.identity && verified.evidenceKey === state.evidenceKey, "The live auth private identity is invalid.");
  invariant(typeof state.password === "string" && state.password.length >= 20 && state.password.length <= 128, "The live auth password state is invalid.");
  invariant(typeof readCapture === "function", "The live auth capture reader is unavailable.");
  invariant(typeof persistState === "function", "The live auth private state writer is unavailable.");
  invariant(typeof persistSession === "function", "The live auth session handoff is unavailable.");
  invariant(typeof currentTime === "function", "The live auth clock is unavailable.");
  assertIdentityDeliveryWindow(state, currentTime, INITIAL_DELIVERY_WINDOW_MS);

  const signup = await liveFetch(fetchImpl, "/api/auth/sign-up/email", {
    method: "POST",
    headers: headers({ json: true }),
    body: JSON.stringify({
      name: "AzylGo release smoke",
      email: state.email,
      password: state.password,
      callbackURL: LIVE_AUTH_CALLBACK,
    }),
  }, timeoutMs);
  const signupPayload = await boundedJson(signup);
  invariant(signup.status === 200, `Live signup returned HTTP ${signup.status}.`);
  invariant(signupPayload?.user?.email?.toLowerCase() === state.email.toLowerCase(), "Live signup returned the wrong account.");
  invariant(signupPayload?.user?.emailVerified === false, "Live signup skipped e-mail verification.");
  invariant(signupPayload?.token == null, "Live signup unexpectedly returned a session token.");

  let capture = await readCapture(state, { phase: "initial" });
  if (capture == null) {
    assertIdentityDeliveryWindow(state, currentTime, RETRY_DELIVERY_WINDOW_MS);
    const resend = await liveFetch(fetchImpl, "/api/auth/send-verification-email", {
      method: "POST",
      headers: headers({ json: true }),
      body: JSON.stringify({
        email: state.email,
        callbackURL: LIVE_AUTH_CALLBACK,
      }),
    }, timeoutMs);
    const resendPayload = await boundedJson(resend);
    invariant(
      resend.status === 200 && resendPayload?.status === true,
      `Live verification e-mail retry returned HTTP ${resend.status}.`,
    );
    capture = await readCapture(state, { phase: "retry" });
  }
  invariant(capture != null, "The routed auth e-mail capture did not arrive before the deadline.");
  const captureValues = captureAction(capture, state);
  const actionUrl = await openReleaseSmokeAction({
    secret,
    identity: state.identity,
    header: captureValues.actionHeader,
  });
  const verifyUrl = verificationAction(actionUrl);
  const verification = await liveFetch(fetchImpl, verifyUrl, {
    method: "GET",
    headers: headers({ navigation: "cross-site" }),
  }, timeoutMs);
  invariant([302, 303, 307].includes(verification.status), `Live verification returned HTTP ${verification.status}.`);
  const cookie = sessionCookie(verification);
  exactRedirect(verification, LIVE_AUTH_CALLBACK, "Live verification");

  const session = await liveFetch(fetchImpl, "/api/auth/get-session", {
    method: "GET",
    headers: headers({ json: true, cookie }),
  }, timeoutMs);
  const sessionPayload = await boundedJson(session);
  invariant(session.status === 200, `Live session lookup returned HTTP ${session.status}.`);
  assertSyntheticSession(sessionPayload, state.email);
  await persistSession(cookie);

  const confirmation = await liveFetch(fetchImpl, LIVE_AUTH_CALLBACK, {
    method: "GET",
    headers: headers({ cookie, navigation: "cross-site" }),
  }, timeoutMs);
  exactRedirect(confirmation, "/onboarding", "Live confirmation page");

  const onboarding = await liveFetch(fetchImpl, "/onboarding", {
    method: "GET",
    headers: headers({ cookie, navigation: "same-origin" }),
  }, timeoutMs);
  invariant(onboarding.status === 200 && /text\/html/i.test(onboarding.headers.get("content-type") || ""), "Live onboarding did not return HTML.");
  const onboardingHtml = await boundedText(onboarding, MAX_HTML_BYTES);
  invariant(/id=["']account-mode-title["']/i.test(onboardingHtml), "Mandatory account mode did not render.");
  invariant(/name=["']accountMode["']/i.test(onboardingHtml), "Mandatory account mode choices did not render.");
  invariant(!/name=["'](?:currentLocation|protectionStatus)["']/i.test(onboardingHtml), "Situation intake rendered before account mode.");

  const cabinet = await liveFetch(fetchImpl, "/konto", {
    method: "GET",
    headers: headers({ cookie, navigation: "same-origin" }),
  }, timeoutMs);
  exactRedirect(cabinet, "/onboarding", "Empty-role cabinet");

  const intake = await liveFetch(fetchImpl, "/api/portal/intake", {
    method: "GET",
    headers: headers({ json: true, cookie }),
  }, timeoutMs);
  const intakePayload = await boundedJson(intake);
  invariant(intake.status === 403 && intakePayload?.status === 403, "Unconfigured intake did not return 403.");
  invariant(intakePayload?.code === "SELF_ACCOUNT_REQUIRED" && intakePayload?.retryable === false, "Unconfigured intake bypassed the self-account gate.");

  const marker = String(state.oauthMarker || "");
  invariant(/^[a-f0-9]{64}$/.test(marker), "The live auth OAuth cleanup marker is invalid.");
  const recordState = async (provider, value, startedAt) => {
    if (value) state.oauthStates = { ...(state.oauthStates || {}), [provider]: value };
    state.oauthStartedAt = { ...(state.oauthStartedAt || {}), [provider]: startedAt };
    await persistState(state);
  };
  await socialStart(fetchImpl, "google", marker, captureValues.oauthClientIdSha256.google, recordState, timeoutMs);
  await rejectedAppleSocialStart(fetchImpl, timeoutMs);
  invariant(
    /^[A-Za-z0-9_-]{16,256}$/.test(state.oauthStates?.google || "")
      && Object.keys(state.oauthStates || {}).length === 1,
    "The live OAuth cleanup states are incomplete.",
  );
  const evidence = flowEvidence(buildSha);
  assertProductionLiveAuthEvidence(evidence, { buildSha });
  return evidence;
}

export async function prepareProductionLiveAuthSmoke({
  environment = process.env,
  now = new Date(),
  nonce,
  passwordBytes,
} = {}) {
  const buildSha = normalizeBuildSha(environment.GITHUB_SHA || environment.AZYLGO_EXPECTED_BUILD_SHA);
  const secret = normalizeSecret(environment.AZYLGO_RELEASE_SMOKE_SECRET);
  const identity = await createReleaseSmokeIdentity({
    secret,
    buildSha,
    now,
    nonce,
    ttlSeconds: RELEASE_SMOKE_TTL_SECONDS,
  });
  const entropy = passwordBytes ?? randomBytes(32);
  invariant(entropy instanceof Uint8Array && entropy.byteLength >= 24, "The live auth password entropy is invalid.");
  const state = {
    schemaVersion: 1,
    kind: LIVE_AUTH_STATE_KIND,
    release: "v1",
    buildSha,
    createdAt: now.toISOString(),
    expiresAt: identity.expiresAt,
    email: identity.email,
    identity: identity.identity,
    evidenceKey: identity.evidenceKey,
    oauthMarker: identity.evidenceKey.split("/").at(-1).replace(/\.json$/, ""),
    oauthStates: {},
    oauthStartedAt: {},
    password: `A9!${Buffer.from(entropy).toString("base64url")}`,
  };
  const path = statePath(environment);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(state), { encoding: "utf8", mode: 0o600, flag: "wx" });
  if (process.platform !== "win32") await chmod(path, 0o600);
  invariant(environment.GITHUB_ENV, "GITHUB_ENV is required for the live auth route handoff.");
  await appendFile(environment.GITHUB_ENV, `AZYLGO_RELEASE_SMOKE_RECIPIENT=${state.email}\n`, "utf8");
  process.stdout.write(`::add-mask::${state.email}\n::add-mask::${state.password}\n`);
  return {
    schemaVersion: 1,
    kind: "azylgo-production-live-auth-preparation",
    result: "prepared",
    release: "v1",
    buildSha,
    expiresAt: state.expiresAt,
    sensitiveValuesRecorded: false,
  };
}

async function readPrivateState(environment = process.env) {
  const path = statePath(environment);
  const information = await stat(path);
  invariant(information.isFile() && information.size > 0 && information.size <= 16_384, "The live auth state file is invalid.");
  const state = JSON.parse(await readFile(path, "utf8"));
  invariant(state?.schemaVersion === 1 && state?.kind === LIVE_AUTH_STATE_KIND, "The live auth state schema is invalid.");
  return { state, path };
}

async function persistPrivateState(state, path) {
  const temporary = `${path}.next`;
  await unlink(temporary).catch((error) => {
    if (error?.code !== "ENOENT") throw error;
  });
  await writeFile(temporary, JSON.stringify(state), { encoding: "utf8", mode: 0o600, flag: "wx" });
  if (process.platform !== "win32") await chmod(temporary, 0o600);
  await rename(temporary, path);
}

function lateWriteBarrierPassed(state, now = new Date()) {
  const expiresAt = Date.parse(state.expiresAt);
  const quiescenceStartedAt = Date.parse(state.quiescenceStartedAt);
  const quiescedAt = Date.parse(state.quiescedAt);
  const nowMs = now instanceof Date ? now.getTime() : Number.NaN;
  return Number.isFinite(expiresAt)
    && Number.isFinite(quiescenceStartedAt)
    && Number.isFinite(quiescedAt)
    && Number.isFinite(nowMs)
    && quiescenceStartedAt >= Date.parse(state.createdAt) - 120_000
    && quiescedAt >= quiescenceStartedAt
    && quiescedAt >= expiresAt + LATE_WRITE_CLOCK_SKEW_MS + LATE_WRITE_HANDLER_DRAIN_MS
    && nowMs >= quiescedAt;
}

export async function quiesceProductionLiveAuthSmoke({
  environment = process.env,
  currentTime = () => new Date(),
  sleep = (milliseconds) => new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds)),
} = {}) {
  const privateState = await readPrivateState(environment);
  const state = privateState.state;
  const buildSha = normalizeBuildSha(state.buildSha);
  const validationTime = new Date(Date.parse(state.createdAt) + 1_000);
  const verified = await verifyReleaseSmokeIdentity({
    secret: normalizeSecret(environment.AZYLGO_RELEASE_SMOKE_SECRET),
    email: state.email,
    buildSha,
    now: validationTime,
  });
  invariant(
    verified.identity === state.identity
      && verified.evidenceKey === state.evidenceKey
      && verified.expiresAt === state.expiresAt,
    "The live auth quiescence identity is invalid.",
  );

  const removedAt = currentTime();
  invariant(removedAt instanceof Date && Number.isFinite(removedAt.getTime()), "The mail-route removal timestamp is invalid.");
  const routeRemoved = String(environment.AZYLGO_RELEASE_SMOKE_ROUTE_REMOVED || "").toLowerCase() === "true";
  state.quiescenceStartedAt = removedAt.toISOString();
  state.temporaryMailRouteRemoved = routeRemoved;
  await persistPrivateState(state, privateState.path);

  const target = Date.parse(state.expiresAt) + LATE_WRITE_CLOCK_SKEW_MS + LATE_WRITE_HANDLER_DRAIN_MS;
  invariant(Number.isFinite(target) && target - removedAt.getTime() <= (RELEASE_SMOKE_TTL_SECONDS * 1_000) + 120_000, "The live auth quiescence deadline is invalid.");
  while (currentTime().getTime() < target) {
    const remaining = target - currentTime().getTime();
    await sleep(Math.min(remaining, 30_000));
  }
  const quiescedAt = currentTime();
  invariant(quiescedAt instanceof Date && quiescedAt.getTime() >= target, "The live auth quiescence barrier did not complete.");
  state.quiescedAt = quiescedAt.toISOString();
  await persistPrivateState(state, privateState.path);
  return {
    schemaVersion: 1,
    kind: "azylgo-production-live-auth-quiescence",
    result: "pass",
    release: "v1",
    buildSha,
    temporaryMailRouteRemoved: routeRemoved,
    signedIdentityExpired: true,
    lateWriteClockSkewElapsed: true,
    inFlightHandlerDrainElapsed: true,
    sensitiveValuesRecorded: false,
  };
}

const R2_CHILD_ENVIRONMENT_KEYS_TO_STRIP = Object.freeze([
  "AZYLGO_RELEASE_SMOKE_SECRET",
  "AZYLGO_RELEASE_SMOKE_RECIPIENT",
  "CLOUDFLARE_API_KEY",
  "CLOUDFLARE_EMAIL",
  "CLOUDFLARE_DEPLOY_API_TOKEN",
  "CLOUDFLARE_EMAIL_SENDING_API_EMAIL",
  "CLOUDFLARE_EMAIL_SENDING_GLOBAL_API_KEY",
  "CLOUDFLARE_EMAIL_SENDING_API_TOKEN",
  "CLOUDFLARE_ZONE_API_TOKEN",
  "CLOUDFLARE_ADMIN_API_TOKEN",
  "CLOUDFLARE_AUDIT_TOKEN",
  "CLOUDFLARE_DEPLOY_TOKEN",
  "CLOUDFLARE_ZONE_SECURITY_API_TOKEN",
  "ADMIN_TOKEN",
  "AUDIT_TOKEN",
  "PRIMARY_TOKEN",
  "LEGACY_TOKEN",
  "ZONE_SECURITY_TOKEN",
  "EMAIL_SENDING_TOKEN",
  "EMAIL_SENDING_API_EMAIL",
  "EMAIL_SENDING_GLOBAL_API_KEY",
]);

export function r2ChildEnvironment(environment = process.env) {
  const childEnvironment = { ...environment };
  for (const name of R2_CHILD_ENVIRONMENT_KEYS_TO_STRIP) delete childEnvironment[name];
  return childEnvironment;
}

function runChild(command, args, maxBytes = 16_384, environment = process.env) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: process.cwd(),
      env: environment,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let bytes = 0;
    let timedOut = false;
    const chunks = [];
    const collect = (chunk) => {
      bytes += chunk.byteLength;
      if (bytes <= maxBytes) chunks.push(chunk);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, CHILD_TIMEOUT_MS);
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.once("error", (error) => {
      clearTimeout(timer);
      rejectPromise(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        rejectPromise(new Error("The Cloudflare R2 command timed out."));
        return;
      }
      resolvePromise({
        code: Number(code),
        oversized: bytes > maxBytes,
        output: Buffer.concat(chunks).toString("utf8"),
      });
    });
  });
}

function npxCommand() {
  return process.platform === "win32" ? "npx.cmd" : "npx";
}

function bucketName(environment) {
  const value = String(environment.CLOUDFLARE_R2_BUCKET_NAME || "").trim();
  invariant(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value), "The release R2 bucket is invalid.");
  return value;
}

function captureFile(state, environment) {
  const suffix = state.evidenceKey.split("/").at(-1);
  invariant(/^[a-f0-9]{64}\.json$/.test(suffix), "The release capture key is invalid.");
  return insideRunnerTemp(
    `${environment.RUNNER_TEMP}/azylgo-release-private/${suffix}`,
    environment,
    "The release capture file",
  );
}

async function r2Command(action, objectPath, environment, file) {
  const args = [
    "--no-install", "wrangler", "r2", "object", action, objectPath,
    "--remote", "--jurisdiction", "eu",
    "--config", "dist/server/wrangler.json",
  ];
  if (file && action === "get") args.push("--file", file);
  if (file && action === "put") args.push("--file", file);
  if (action === "delete") args.push("--force");
  return runChild(npxCommand(), args, 16_384, r2ChildEnvironment(environment));
}

export function r2ObjectIsMissing(result) {
  if (result.code === 0 || result.oversized) return false;
  const lines = String(result.output || "")
    .replace(/\u001B\[[0-?]*[ -\/]*[@-~]/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.some((line) => /^(?:[x✘]\s*)?(?:\[ERROR\]\s*)?The specified key does not exist\.$/i.test(line));
}

async function getRemoteObject(objectKey, environment = process.env) {
  const privateFile = captureFile({ evidenceKey: objectKey }, environment);
  await mkdir(dirname(privateFile), { recursive: true, mode: 0o700 });
  await unlink(privateFile).catch((error) => {
    if (error?.code !== "ENOENT") throw error;
  });
  const result = await r2Command("get", `${bucketName(environment)}/${objectKey}`, environment, privateFile);
  if (r2ObjectIsMissing(result)) {
    await unlink(privateFile).catch(() => {});
    return null;
  }
  invariant(result.code === 0 && !result.oversized, "The release capture object could not be read.");
  const information = await stat(privateFile);
  invariant(information.size > 0 && information.size <= 16_384, "The release capture object is invalid.");
  const value = await readFile(privateFile);
  await unlink(privateFile);
  return value;
}

export async function readRemoteCaptureWithRetry(state, {
  environment = process.env,
  attempts = RETRIED_CAPTURE_ATTEMPTS,
  delayMs = 2_000,
  returnNullOnDeadline = false,
} = {}) {
  invariant(Number.isSafeInteger(attempts) && attempts >= 1 && attempts <= 120, "The release capture retry count is invalid.");
  invariant(Number.isSafeInteger(delayMs) && delayMs >= 0 && delayMs <= 10_000, "The release capture retry delay is invalid.");
  invariant(typeof returnNullOnDeadline === "boolean", "The release capture retry mode is invalid.");
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const bytes = await getRemoteObject(state.evidenceKey, environment);
    if (bytes) {
      try {
        return JSON.parse(bytes.toString("utf8"));
      } catch {
        throw new Error("The release capture contains invalid JSON.");
      }
    }
    if (attempt < attempts) await new Promise((resolvePromise) => setTimeout(resolvePromise, delayMs));
  }
  if (returnNullOnDeadline) return null;
  throw new Error("The routed auth e-mail capture did not arrive before the deadline.");
}

async function deleteRemoteCapture(state, environment = process.env) {
  const objectPath = `${bucketName(environment)}/${state.evidenceKey}`;
  const deleted = await r2Command("delete", objectPath, environment);
  invariant(deleted.code === 0 && !deleted.oversized, "The release capture could not be deleted.");
  invariant(await getRemoteObject(state.evidenceKey, environment) === null, "The release capture still exists after cleanup.");
}

async function preflightR2Cleanup(state, environment = process.env) {
  const key = `internal/release-smoke-preflight/v1/${state.oauthMarker}.json`;
  invariant(key !== state.evidenceKey, "The R2 cleanup preflight key collided with the capture.");
  const file = insideRunnerTemp(
    `${environment.RUNNER_TEMP}/azylgo-release-private/r2-preflight-${state.oauthMarker}.json`,
    environment,
    "The R2 cleanup preflight file",
  );
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const payload = Buffer.from('{"kind":"azylgo-release-smoke-cleanup-preflight"}');
  await writeFile(file, payload, { mode: 0o600, flag: "wx" });
  let primaryFailure = null;
  try {
    const objectPath = `${bucketName(environment)}/${key}`;
    const put = await r2Command("put", objectPath, environment, file);
    invariant(put.code === 0 && !put.oversized, "The R2 cleanup write preflight failed.");
    const read = await getRemoteObject(key, environment);
    invariant(read?.equals(payload), "The R2 cleanup read preflight failed.");
  } catch (error) {
    primaryFailure = error;
  } finally {
    await unlink(file).catch(() => {});
  }
  let cleanupFailure = null;
  try {
    const objectPath = `${bucketName(environment)}/${key}`;
    const deleted = await r2Command("delete", objectPath, environment);
    invariant(deleted.code === 0 && !deleted.oversized, "The R2 cleanup delete preflight failed.");
    invariant(await getRemoteObject(key, environment) === null, "The R2 cleanup preflight left an object behind.");
  } catch (error) {
    cleanupFailure = error;
  }
  if (cleanupFailure) throw new Error("The R2 cleanup preflight could not remove its remote probe.");
  if (primaryFailure) throw primaryFailure;
}

function normalizeD1RestParameter(value) {
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "1" : "0";
  invariant(Number.isSafeInteger(value), "The D1 cleanup parameter is invalid.");
  return String(value);
}

function normalizeD1RestStatement(statement) {
  invariant(
    statement && typeof statement === "object" && !Array.isArray(statement),
    "The D1 cleanup statement is invalid.",
  );
  invariant(
    typeof statement.sql === "string" && statement.sql.length > 0 && statement.sql.length <= 100_000,
    "The D1 cleanup SQL is invalid.",
  );
  const params = statement.params ?? [];
  invariant(
    Array.isArray(params) && params.length <= 100,
    "The D1 cleanup parameter list is invalid.",
  );
  return {
    sql: statement.sql,
    params: params.map(normalizeD1RestParameter),
  };
}

export function normalizeD1RestQuery(body) {
  invariant(body && typeof body === "object" && !Array.isArray(body), "The D1 cleanup request is invalid.");
  if ("batch" in body) {
    invariant(Array.isArray(body.batch) && body.batch.length > 0, "The D1 cleanup batch is invalid.");
    return { batch: body.batch.map(normalizeD1RestStatement) };
  }
  return normalizeD1RestStatement(body);
}

function createD1Query(environment = process.env, fetchImpl = fetch) {
  const accountId = String(environment.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const databaseId = String(environment.CLOUDFLARE_D1_DATABASE_ID || "").trim();
  const token = String(environment.CLOUDFLARE_API_TOKEN || "").trim();
  invariant(/^[a-f0-9]{32}$/i.test(accountId), "The Cloudflare account ID is invalid.");
  invariant(/^[a-f0-9-]{32,64}$/i.test(databaseId), "The D1 database ID is invalid.");
  invariant(token.length >= 20 && token.length <= 2_048 && !/[\r\n]/.test(token), "The Cloudflare token is invalid.");
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`;
  return async (body) => {
    const response = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(normalizeD1RestQuery(body)),
      signal: AbortSignal.timeout(60_000),
    });
    const payload = await boundedJson(response, 512_000);
    invariant(response.ok && payload?.success !== false, "The D1 cleanup query failed.");
    invariant(Array.isArray(payload?.result) && payload.result.length > 0, "The D1 cleanup result is invalid.");
    invariant(payload.result.every((entry) => entry?.success !== false), "The D1 cleanup batch failed.");
    return payload.result;
  };
}

async function queryRows(queryD1, sql, params = []) {
  const result = await queryD1({ sql, params });
  invariant(result.length === 1 && Array.isArray(result[0]?.results), "The D1 query shape is invalid.");
  return result[0].results;
}

function oneRow(rows, label) {
  invariant(rows.length === 1, `${label} did not return exactly one row.`);
  return rows[0];
}

function count(row, label) {
  const value = Number(row?.count);
  invariant(Number.isSafeInteger(value) && value >= 0, `${label} returned an invalid count.`);
  return value;
}

async function preflightD1Cleanup(state, queryD1) {
  const id = crypto.randomUUID();
  const key = `azylgo-release-smoke-preflight|${state.oauthMarker}`;
  const result = await queryD1({
    batch: [
      {
        sql: `INSERT INTO "rateLimit" (id, "key", "count", "lastRequest") VALUES (?, ?, 1, 0)`,
        params: [id, key],
      },
      {
        sql: `DELETE FROM "rateLimit" WHERE id = ? AND "key" = ?`,
        params: [id, key],
      },
    ],
  });
  invariant(result.length === 2, "The D1 cleanup write preflight is incomplete.");
  const remaining = oneRow(await queryRows(
    queryD1,
    `SELECT COUNT(*) AS count FROM "rateLimit" WHERE id = ? OR "key" = ?`,
    [id, key],
  ), "The D1 cleanup preflight count");
  invariant(count(remaining, "The D1 cleanup preflight count") === 0, "The D1 cleanup preflight left a row behind.");
}

export function normalizeRunnerIp(value) {
  invariant(isIP(value), "The runner network identity is invalid.");
  const normalized = normalizeIP(value, { ipv6Subnet: 64 });
  invariant(isIP(normalized), "The runner network identity could not be normalized.");
  return normalized;
}

async function discoverRunnerIp(fetchImpl = fetch) {
  const response = await fetchImpl(`${LIVE_AUTH_ORIGIN}/cdn-cgi/trace`, {
    method: "GET",
    redirect: "error",
    headers: { accept: "text/plain", "user-agent": "AzylGo production release verifier" },
    signal: AbortSignal.timeout(20_000),
  });
  invariant(response.status === 200 && /text\/plain/i.test(response.headers.get("content-type") || ""), "The runner network identity probe failed.");
  const text = await boundedText(response, 4_096);
  const values = text.split(/\r?\n/).filter(Boolean).map((line) => line.split("="));
  const ipRows = values.filter(([key]) => key === "ip");
  invariant(ipRows.length === 1 && ipRows[0].length === 2, "The runner network identity is invalid.");
  return normalizeRunnerIp(ipRows[0][1]);
}

async function snapshotRateLimits(state, queryD1, fetchImpl = fetch) {
  const ip = await discoverRunnerIp(fetchImpl);
  const keys = [
    `${ip}|/sign-up/email`,
    `${ip}|/send-verification-email`,
    `${ip}|/verify-email`,
    `${ip}|/get-session`,
    `${ip}|/sign-in/social`,
  ];
  const rows = await queryRows(
    queryD1,
    `SELECT id, "key", "count", "lastRequest" FROM "rateLimit"
      WHERE "key" IN (?, ?, ?, ?, ?) ORDER BY "key"`,
    keys,
  );
  invariant(rows.every((row) => keys.includes(row.key)), "The rate-limit snapshot returned an unrelated row.");
  invariant(new Set(rows.map((row) => row.key)).size === rows.length, "The rate-limit snapshot contains duplicates.");
  for (const row of rows) {
    invariant(/^[A-Za-z0-9-]{20,64}$/.test(String(row.id)), "The rate-limit snapshot ID is invalid.");
    invariant(Number.isSafeInteger(Number(row.count)) && Number(row.count) >= 0, "The rate-limit snapshot count is invalid.");
    invariant(Number.isSafeInteger(Number(row.lastRequest)) && Number(row.lastRequest) >= 0, "The rate-limit snapshot timestamp is invalid.");
  }
  state.rateLimitSnapshot = { keys, rows };
}

function sqlIdentifier(value) {
  invariant(/^[A-Za-z_][A-Za-z0-9_]*$/.test(value), "The D1 schema contains an unsafe identifier.");
  return `"${value}"`;
}

const D1_SCHEMA_BATCH_SIZE = 50;
const D1_COMPOUND_SELECT_LIMIT = 5;
const D1_BOUND_PARAMETER_LIMIT = 100;

async function portalAccountForeignKeys(queryD1) {
  const tableRows = await queryRows(queryD1, "PRAGMA table_list");
  const tableNames = tableRows
    .filter((row) => (
      row.schema === "main"
        && row.type === "table"
        && !/^sqlite_/i.test(String(row.name))
        && String(row.name).toLowerCase() !== "_cf_kv"
    ))
    .map((row) => String(row.name))
    .sort((left, right) => left.localeCompare(right));
  invariant(
    tableNames.length > 0
      && tableNames.length <= 256
      && new Set(tableNames).size === tableNames.length,
    "The D1 table inventory is invalid.",
  );
  for (const tableName of tableNames) sqlIdentifier(tableName);

  const foreignKeys = [];
  for (let offset = 0; offset < tableNames.length; offset += D1_SCHEMA_BATCH_SIZE) {
    const batchNames = tableNames.slice(offset, offset + D1_SCHEMA_BATCH_SIZE);
    const results = await queryD1({
      batch: batchNames.map((tableName) => ({
        sql: `PRAGMA foreign_key_list(${sqlIdentifier(tableName)})`,
        params: [],
      })),
    });
    invariant(results.length === batchNames.length, "The D1 foreign-key inventory is incomplete.");
    for (const [index, result] of results.entries()) {
      invariant(Array.isArray(result?.results), "The D1 foreign-key inventory result is invalid.");
      for (const row of result.results) {
        if (row.table !== "accounts" || row.to !== "id") continue;
        const childColumn = String(row.from);
        sqlIdentifier(childColumn);
        foreignKeys.push({ child_table: batchNames[index], child_column: childColumn });
      }
    }
  }
  foreignKeys.sort((left, right) => (
    left.child_table.localeCompare(right.child_table)
      || left.child_column.localeCompare(right.child_column)
  ));
  invariant(
    foreignKeys.length > 0
      && new Set(foreignKeys.map((entry) => `${entry.child_table}.${entry.child_column}`)).size === foreignKeys.length,
    "The portal foreign-key inventory is invalid.",
  );
  return foreignKeys;
}

async function portalContext(queryD1, user, state) {
  const accounts = await queryRows(
    queryD1,
    `SELECT id, auth_user_id, email, display_name FROM accounts
      WHERE auth_user_id = ? OR email = ? COLLATE NOCASE`,
    [user.id, state.email],
  );
  if (accounts.length === 0) return null;
  const account = oneRow(accounts, "The synthetic portal account");
  invariant(account.auth_user_id === user.id, "The synthetic portal user binding is invalid.");
  invariant(String(account.email).toLowerCase() === state.email.toLowerCase(), "The synthetic portal e-mail is invalid.");
  invariant(account.display_name === state.email, "The synthetic portal name is invalid.");
  invariant(/^[A-Za-z0-9-]{20,64}$/.test(String(account.id)), "The synthetic portal ID is invalid.");

  const representatives = await queryRows(
    queryD1,
    `SELECT id, account_id, organization_name FROM representative_profiles WHERE account_id = ?`,
    [account.id],
  );
  const representative = oneRow(representatives, "The synthetic bootstrap representative");
  invariant(representative.account_id === account.id && representative.organization_name == null, "The synthetic bootstrap representative is not minimal.");
  invariant(/^[A-Za-z0-9-]{20,64}$/.test(String(representative.id)), "The synthetic representative ID is invalid.");
  const accessCount = oneRow(await queryRows(
    queryD1,
    `SELECT COUNT(*) AS count FROM profile_access_grants WHERE representative_id = ?`,
    [representative.id],
  ), "The synthetic representative access count");
  invariant(count(accessCount, "The synthetic representative access count") === 0, "The synthetic account has representative access data.");

  const foreignKeys = await portalAccountForeignKeys(queryD1);
  for (let offset = 0; offset < foreignKeys.length; offset += D1_COMPOUND_SELECT_LIMIT) {
    const chunk = foreignKeys.slice(offset, offset + D1_COMPOUND_SELECT_LIMIT);
    const expectedReferences = new Set(chunk.map((entry) => `${entry.child_table}.${entry.child_column}`));
    const inventorySql = chunk.map((entry) => {
      const table = sqlIdentifier(String(entry.child_table));
      const column = sqlIdentifier(String(entry.child_column));
      return `SELECT '${entry.child_table}.${entry.child_column}' AS reference, COUNT(*) AS count FROM ${table} WHERE ${column} = ?`;
    }).join(" UNION ALL ");
    const references = await queryRows(queryD1, inventorySql, chunk.map(() => account.id));
    const returnedReferences = references.map((reference) => String(reference.reference));
    invariant(
      references.length === chunk.length
        && new Set(returnedReferences).size === references.length
        && returnedReferences.every((reference) => expectedReferences.has(reference)),
      "The portal reference inventory is incomplete.",
    );
    for (const reference of references) {
      const referenceName = String(reference.reference);
      const expected = referenceName === "representative_profiles.account_id" ? 1 : 0;
      invariant(count(reference, "The portal reference inventory") === expected, `The synthetic portal account has unexpected ${referenceName} rows.`);
    }
  }
  return { account, representative, foreignKeys };
}

function storedTimestamp(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^\d{12,16}$/.test(value)) return Number(value);
  return Date.parse(String(value || ""));
}

function recordedOAuthStates(state) {
  const entries = Object.entries(state.oauthStates || {});
  invariant(
    entries.length <= 1
      && entries.every(([provider, value]) => (
        provider === "google"
          && typeof value === "string"
          && /^[A-Za-z0-9_-]{16,256}$/.test(value)
      ))
      && new Set(entries.map(([, value]) => value)).size === entries.length,
    "The recorded OAuth cleanup states are invalid.",
  );
  return entries.map(([, value]) => value);
}

async function inspectCleanupState(queryD1, state, { allowPreviouslyCleaned = false } = {}) {
  const users = await queryRows(
    queryD1,
    `SELECT id, name, email, emailVerified, createdAt FROM "user"
      WHERE email = ? COLLATE NOCASE`,
    [state.email],
  );
  const orphanPortal = await queryRows(queryD1, `SELECT id FROM accounts WHERE email = ? COLLATE NOCASE`, [state.email]);
  const markerRows = await queryRows(queryD1, `SELECT identifier, value, expiresAt FROM "verification"
    WHERE json_valid(value)
      AND json_extract(value, '$.azylgoReleaseSmoke') = ?
    ORDER BY identifier`, [state.oauthMarker]);
  invariant(
    markerRows.length <= 1
      && new Set(markerRows.map((row) => row.identifier)).size === markerRows.length,
    "The synthetic OAuth marker matched invalid rows.",
  );
  const recordedStates = recordedOAuthStates(state);
  const recordedRows = recordedStates.length > 0
    ? await queryRows(
        queryD1,
        `SELECT identifier, value, expiresAt FROM "verification"
          WHERE identifier IN (${recordedStates.map(() => "?").join(", ")})
          ORDER BY identifier`,
        recordedStates,
      )
    : [];
  invariant(
    recordedRows.length <= recordedStates.length
      && new Set(recordedRows.map((row) => row.identifier)).size === recordedRows.length
      && recordedRows.every((row) => recordedStates.includes(row.identifier)),
    "The recorded OAuth state lookup returned invalid rows.",
  );
  invariant(
    allowPreviouslyCleaned
      ? recordedRows.length === 0 || recordedRows.length === recordedStates.length
      : recordedRows.length === recordedStates.length,
    "A recorded OAuth state row is missing.",
  );
  const oauthRowsByIdentifier = new Map();
  for (const row of [...markerRows, ...recordedRows]) {
    const previous = oauthRowsByIdentifier.get(row.identifier);
    invariant(
      !previous
        || (previous.value === row.value
          && storedTimestamp(previous.expiresAt) === storedTimestamp(row.expiresAt)),
      "The recorded OAuth state lookup is inconsistent.",
    );
    oauthRowsByIdentifier.set(row.identifier, row);
  }
  const oauthRows = [...oauthRowsByIdentifier.values()]
    .sort((left, right) => String(left.identifier).localeCompare(String(right.identifier)));
  invariant(oauthRows.length <= 1, "The synthetic OAuth cleanup scope is too broad.");
  const oauthProviders = new Set();
  for (const row of oauthRows) {
    let payload;
    try {
      payload = JSON.parse(row.value);
    } catch {
      throw new Error("The synthetic OAuth state payload is invalid.");
    }
    invariant(row.identifier === payload.oauthState, "The synthetic OAuth state identifier is invalid.");
    invariant(payload.azylgoReleaseSmoke === state.oauthMarker, "The synthetic OAuth cleanup marker is invalid.");
    invariant(payload.callbackURL === "/onboarding" && payload.newUserURL === "/onboarding", "The synthetic OAuth callback state is invalid.");
    invariant(payload.errorURL === "/rejestracja?lang=pl&returnTo=%2Fonboarding&oauthError=1", "The synthetic OAuth error state is invalid.");
    invariant(payload.requestSignUp === true && typeof payload.codeVerifier === "string", "The synthetic OAuth state shape is invalid.");
    const provider = payload.azylgoReleaseSmokeProvider;
    invariant(provider === "google" && !oauthProviders.has(provider), "The synthetic OAuth provider marker is invalid.");
    oauthProviders.add(provider);
    const recordedState = state.oauthStates?.[provider];
    invariant(recordedState == null || recordedState === row.identifier, "The recorded OAuth state does not match its provider row.");
    const rowExpiresAt = storedTimestamp(row.expiresAt);
    const payloadExpiresAt = storedTimestamp(payload.expiresAt);
    const startedAt = Date.parse(state.oauthStartedAt?.[provider]);
    invariant(
      Number.isFinite(rowExpiresAt)
        && Number.isFinite(payloadExpiresAt)
        && Number.isFinite(startedAt)
        && rowExpiresAt >= startedAt + (8 * 60_000)
        && rowExpiresAt <= startedAt + (12 * 60_000)
        && payloadExpiresAt >= startedAt + (8 * 60_000)
        && payloadExpiresAt <= startedAt + (12 * 60_000)
        && Math.abs(rowExpiresAt - payloadExpiresAt) <= 120_000,
      "The synthetic OAuth state timestamp is invalid.",
    );
  }
  if (state.flowPassed && !allowPreviouslyCleaned) {
    invariant(
      oauthRows.length === 1
        && recordedStates.length === 1
        && oauthProviders.has("google"),
      "The passed flow does not have exactly one Google OAuth state.",
    );
  }

  if (users.length === 0) {
    invariant(orphanPortal.length === 0, "Cleanup found an orphaned portal account.");
    return { phase: "absent", user: null, portal: null, oauthRows };
  }
  const user = oneRow(users, "The synthetic auth user");
  invariant(String(user.email).toLowerCase() === state.email.toLowerCase(), "Cleanup resolved the wrong auth user.");
  invariant(/^acct_[A-Za-z0-9_-]{20,96}$/.test(String(user.name)), "The synthetic auth user name is invalid.");
  invariant(/^[A-Za-z0-9-]{20,64}$/.test(String(user.id)), "The synthetic auth user ID is invalid.");
  const createdAt = storedTimestamp(user.createdAt);
  invariant(Number.isFinite(createdAt) && createdAt >= Date.parse(state.createdAt) - 120_000, "The synthetic auth user timestamp is invalid.");
  const verified = user.emailVerified === true || Number(user.emailVerified) === 1;
  const credentials = await queryRows(queryD1, `SELECT id, accountId, providerId, userId,
    CASE WHEN password IS NOT NULL THEN 1 ELSE 0 END AS has_password
    FROM "account" WHERE userId = ?`, [user.id]);
  const credential = oneRow(credentials, "The synthetic credential account");
  invariant(credential.userId === user.id && credential.providerId === "credential" && Number(credential.has_password) === 1, "The synthetic credential account is invalid.");
  invariant(/^[A-Za-z0-9-]{20,128}$/.test(String(credential.id)) && String(credential.accountId).length >= 1, "The synthetic credential identity is invalid.");
  const sessions = oneRow(await queryRows(queryD1, `SELECT COUNT(*) AS count FROM "session" WHERE userId = ?`, [user.id]), "The synthetic session count");
  const sessionCount = count(sessions, "The synthetic session count");
  invariant(sessionCount <= 1, "The synthetic auth user has too many sessions.");
  const auxiliary = oneRow(await queryRows(queryD1, `SELECT
    (SELECT COUNT(*) FROM intake_account_deletion_locks WHERE auth_user_id = ?) AS deletion_locks,
    (SELECT COUNT(*) FROM detention_session_leases WHERE auth_user_id = ?) AS detention_leases,
    (SELECT COUNT(*) FROM profile_email_access WHERE email = ? COLLATE NOCASE) AS email_access`,
  [user.id, user.id, state.email]), "The synthetic auxiliary data count");
  invariant(
    Number(auxiliary.deletion_locks) === 0
      && Number(auxiliary.detention_leases) === 0
      && Number(auxiliary.email_access) === 0,
    "The synthetic auth user has unexpected auxiliary data.",
  );
  const portal = await portalContext(queryD1, user, state);
  invariant(!portal || verified, "An unverified synthetic user has a portal account.");
  if (state.flowPassed) invariant(verified && sessionCount === 1 && portal, "The passed flow cleanup shape is incomplete.");
  return {
    phase: verified ? (portal ? "verified-onboarding" : "verified") : "unverified",
    user,
    credential,
    sessionCount,
    portal,
    oauthRows,
  };
}

function guardStatement(conditions, params, label) {
  invariant(conditions.length > 0, `${label} guard is empty.`);
  invariant(params.length <= D1_BOUND_PARAMETER_LIMIT, `${label} guard has too many bound parameters.`);
  return {
    sql: `SELECT json_extract(CASE WHEN (${conditions.join(" AND ")})
      THEN '{}' ELSE 'azylgo-release-smoke-${label}-failed' END, '$') AS guard`,
    params,
  };
}

function cleanupPreconditions(inspection, state) {
  const conditions = [
    `(SELECT COUNT(*) FROM "verification"
      WHERE json_valid(value) AND json_extract(value, '$.azylgoReleaseSmoke') = ?) = CAST(? AS INTEGER)`,
  ];
  const params = [state.oauthMarker, inspection.oauthRows.length];
  if (!inspection.user) {
    conditions.push(
      `(SELECT COUNT(*) FROM "user" WHERE email = ? COLLATE NOCASE) = 0`,
      `(SELECT COUNT(*) FROM accounts WHERE email = ? COLLATE NOCASE) = 0`,
    );
    params.push(state.email, state.email);
    return [guardStatement(conditions, params, "precondition")];
  }

  const { user, credential, portal, sessionCount } = inspection;
  conditions.push(
    `(SELECT COUNT(*) FROM "user" WHERE id = ? AND email = ? COLLATE NOCASE
      AND name = ? AND emailVerified = CAST(? AS INTEGER)
      AND ((typeof(createdAt) = 'integer' AND createdAt = CAST(? AS INTEGER))
        OR (typeof(createdAt) = 'text' AND createdAt = ?))) = 1`,
    `(SELECT COUNT(*) FROM "account" WHERE id = ? AND userId = ?
      AND providerId = 'credential' AND accountId = ?) = 1`,
    `(SELECT COUNT(*) FROM "session" WHERE userId = ?) = CAST(? AS INTEGER)`,
    `(SELECT COUNT(*) FROM intake_account_deletion_locks WHERE auth_user_id = ?) = 0`,
    `(SELECT COUNT(*) FROM detention_session_leases WHERE auth_user_id = ?) = 0`,
    `(SELECT COUNT(*) FROM profile_email_access WHERE email = ? COLLATE NOCASE) = 0`,
  );
  params.push(
    user.id, state.email, user.name, user.emailVerified, user.createdAt, user.createdAt,
    credential.id, user.id, credential.accountId,
    user.id, sessionCount,
    user.id, user.id, state.email,
  );
  if (!portal) {
    conditions.push(`(SELECT COUNT(*) FROM accounts WHERE auth_user_id = ? OR email = ? COLLATE NOCASE) = 0`);
    params.push(user.id, state.email);
  } else {
    conditions.push(
      `(SELECT COUNT(*) FROM accounts WHERE id = ? AND auth_user_id = ?
        AND email = ? COLLATE NOCASE AND display_name = ?) = 1`,
      `(SELECT COUNT(*) FROM representative_profiles
        WHERE id = ? AND account_id = ? AND organization_name IS NULL) = 1`,
      `(SELECT COUNT(*) FROM profile_access_grants WHERE representative_id = ?) = 0`,
    );
    params.push(
      portal.account.id, user.id, state.email, state.email,
      portal.representative.id, portal.account.id,
      portal.representative.id,
    );
  }
  const guards = [guardStatement(conditions, params, "precondition")];
  if (portal) {
    for (let offset = 0; offset < portal.foreignKeys.length; offset += D1_SCHEMA_BATCH_SIZE) {
      const foreignKeyConditions = [];
      const foreignKeyParams = [];
      for (const foreignKey of portal.foreignKeys.slice(offset, offset + D1_SCHEMA_BATCH_SIZE)) {
        const table = sqlIdentifier(String(foreignKey.child_table));
        const column = sqlIdentifier(String(foreignKey.child_column));
        const expected = foreignKey.child_table === "representative_profiles"
          && foreignKey.child_column === "account_id" ? 1 : 0;
        foreignKeyConditions.push(`(SELECT COUNT(*) FROM ${table} WHERE ${column} = ?) = ${expected}`);
        foreignKeyParams.push(portal.account.id);
      }
      guards.push(guardStatement(foreignKeyConditions, foreignKeyParams, "precondition"));
    }
  }
  return guards;
}

function cleanupPostcondition(inspection, state) {
  const conditions = [
    `(SELECT COUNT(*) FROM "verification"
      WHERE json_valid(value) AND json_extract(value, '$.azylgoReleaseSmoke') = ?) = 0`,
    `(SELECT COUNT(*) FROM "user" WHERE email = ? COLLATE NOCASE) = 0`,
    `(SELECT COUNT(*) FROM accounts WHERE email = ? COLLATE NOCASE) = 0`,
  ];
  const params = [state.oauthMarker, state.email, state.email];
  for (const oauthState of recordedOAuthStates(state)) {
    conditions.push(`(SELECT COUNT(*) FROM "verification" WHERE identifier = ?) = 0`);
    params.push(oauthState);
  }
  if (inspection.user) {
    conditions.push(
      `(SELECT COUNT(*) FROM "session" WHERE userId = ?) = 0`,
      `(SELECT COUNT(*) FROM "account" WHERE userId = ?) = 0`,
      `(SELECT COUNT(*) FROM "verification" WHERE value = ? OR identifier = ? COLLATE NOCASE) = 0`,
    );
    params.push(inspection.user.id, inspection.user.id, inspection.user.id, state.email);
  }
  return guardStatement(conditions, params, "postcondition");
}

function rateLimitRestoreStatements(state) {
  const snapshot = state.rateLimitSnapshot;
  if (!snapshot) return [];
  invariant(
    Array.isArray(snapshot.keys) && snapshot.keys.length === 5
      && new Set(snapshot.keys).size === 5
      && snapshot.keys.every((key) => typeof key === "string" && key.length <= 256),
    "The private rate-limit snapshot keys are invalid.",
  );
  invariant(
    Array.isArray(snapshot.rows) && snapshot.rows.length <= snapshot.keys.length,
    "The private rate-limit snapshot rows are invalid.",
  );
  const statements = [{
    sql: `DELETE FROM "rateLimit" WHERE "key" IN (?, ?, ?, ?, ?)`,
    params: snapshot.keys,
  }];
  for (const row of snapshot.rows) {
    invariant(snapshot.keys.includes(row.key), "The private rate-limit snapshot contains an unrelated key.");
    invariant(/^[A-Za-z0-9-]{20,64}$/.test(String(row.id)), "The private rate-limit snapshot ID is invalid.");
    invariant(Number.isSafeInteger(Number(row.count)) && Number(row.count) >= 0, "The private rate-limit snapshot count is invalid.");
    invariant(Number.isSafeInteger(Number(row.lastRequest)) && Number(row.lastRequest) >= 0, "The private rate-limit snapshot time is invalid.");
    statements.push({
      sql: `INSERT INTO "rateLimit" (id, "key", "count", "lastRequest")
        VALUES (?, ?, CAST(? AS INTEGER), CAST(? AS INTEGER))`,
      params: [row.id, row.key, Number(row.count), Number(row.lastRequest)],
    });
  }
  return statements;
}

async function assertRateLimitRestored(queryD1, state) {
  const snapshot = state.rateLimitSnapshot;
  if (!snapshot) return;
  const current = await queryRows(queryD1, `SELECT id, "key", "count", "lastRequest"
    FROM "rateLimit" WHERE "key" IN (?, ?, ?, ?, ?) ORDER BY "key"`, snapshot.keys);
  const expected = [...snapshot.rows]
    .map((row) => ({ id: row.id, key: row.key, count: Number(row.count), lastRequest: Number(row.lastRequest) }))
    .sort((left, right) => left.key.localeCompare(right.key));
  const actual = current
    .map((row) => ({ id: row.id, key: row.key, count: Number(row.count), lastRequest: Number(row.lastRequest) }))
    .sort((left, right) => left.key.localeCompare(right.key));
  invariant(JSON.stringify(actual) === JSON.stringify(expected), "The release rate-limit state was not restored exactly.");
}

async function deleteD1SmokeState(queryD1, inspection, state) {
  const batch = cleanupPreconditions(inspection, state);
  batch.push({
    sql: `DELETE FROM "verification" WHERE json_valid(value)
      AND json_extract(value, '$.azylgoReleaseSmoke') = ?`,
    params: [state.oauthMarker],
  });
  if (inspection.user) {
    const { user, credential, portal } = inspection;
    if (portal) {
      batch.push(
        {
          sql: `DELETE FROM representative_profiles
            WHERE id = ? AND account_id = ? AND organization_name IS NULL`,
          params: [portal.representative.id, portal.account.id],
        },
        {
          sql: `DELETE FROM accounts WHERE id = ? AND auth_user_id = ?
            AND email = ? COLLATE NOCASE AND display_name = ?`,
          params: [portal.account.id, user.id, state.email, state.email],
        },
      );
    }
    batch.push(
      {
        sql: `DELETE FROM "verification" WHERE value = ? OR identifier = ? COLLATE NOCASE`,
        params: [user.id, state.email],
      },
      { sql: `DELETE FROM "session" WHERE userId = ?`, params: [user.id] },
      {
        sql: `DELETE FROM "account" WHERE id = ? AND userId = ?
          AND providerId = 'credential' AND accountId = ?`,
        params: [credential.id, user.id, credential.accountId],
      },
      {
        sql: `DELETE FROM "user" WHERE id = ? AND email = ? COLLATE NOCASE
          AND name = ? AND emailVerified = CAST(? AS INTEGER)
          AND ((typeof(createdAt) = 'integer' AND createdAt = CAST(? AS INTEGER))
            OR (typeof(createdAt) = 'text' AND createdAt = ?))`,
        params: [
          user.id, state.email, user.name, user.emailVerified,
          user.createdAt, user.createdAt,
        ],
      },
    );
  }
  batch.push(...rateLimitRestoreStatements(state));
  batch.push(cleanupPostcondition(inspection, state));
  const result = await queryD1({ batch });
  invariant(result.length === batch.length, "The atomic D1 cleanup result is incomplete.");
  await assertRateLimitRestored(queryD1, state);
  return batch.length;
}

export async function cleanupProductionLiveAuthSmoke({
  state,
  secret,
  queryD1,
  deleteCapture,
  now = new Date(),
  allowPreviouslyCleaned = false,
}) {
  invariant(state?.schemaVersion === 1 && state?.kind === LIVE_AUTH_STATE_KIND, "The live auth cleanup state is invalid.");
  const buildSha = normalizeBuildSha(state.buildSha);
  const validationTime = new Date(Date.parse(state.createdAt) + 1_000);
  const verified = await verifyReleaseSmokeIdentity({
    secret: normalizeSecret(secret),
    email: state.email,
    buildSha,
    now: validationTime,
  });
  invariant(
    verified.identity === state.identity
      && verified.evidenceKey === state.evidenceKey
      && verified.expiresAt === state.expiresAt,
    "The live auth cleanup identity is invalid.",
  );
  invariant(/^[a-f0-9]{64}$/.test(state.oauthMarker || ""), "The live auth cleanup marker is invalid.");
  invariant(typeof queryD1 === "function" && typeof deleteCapture === "function", "The live auth cleanup bindings are unavailable.");
  const quiescencePassed = lateWriteBarrierPassed(state, now);
  invariant(quiescencePassed, "The live auth late-write barrier has not elapsed.");

  let r2Failure = null;
  let r2Deleted = false;
  try {
    await deleteCapture(state);
    r2Deleted = true;
  } catch (error) {
    r2Failure = error;
  }

  let d1Failure = null;
  let d1FailurePhase = null;
  let inspection;
  let statements = 0;
  try {
    inspection = await inspectCleanupState(queryD1, state, { allowPreviouslyCleaned });
    if (!state.rateLimitSnapshot) {
      invariant(!inspection.user && inspection.oauthRows.length === 0, "Synthetic D1 state exists without a private rate-limit snapshot.");
    }
  } catch (error) {
    d1Failure = error;
    d1FailurePhase = "inspection";
  }
  if (!d1Failure) {
    try {
      statements = await deleteD1SmokeState(queryD1, inspection, state);
    } catch (error) {
      d1Failure = error;
      d1FailurePhase = "atomic batch";
    }
  }

  if (r2Failure || d1Failure) {
    const parts = [
      r2Failure ? "R2" : null,
      d1Failure ? "D1" : null,
    ].filter(Boolean).join(" and ");
    const phase = d1Failure && !r2Failure ? ` during ${d1FailurePhase}` : "";
    throw new Error(`The live auth ${parts} cleanup failed${phase}.`);
  }
  invariant(r2Deleted && inspection, "The live auth cleanup did not complete.");
  return {
    schemaVersion: 1,
    kind: LIVE_AUTH_CLEANUP_EVIDENCE_KIND,
    result: "pass",
    release: "v1",
    buildSha,
    priorAccountState: inspection.phase,
    oauthStateRowsDeleted: inspection.oauthRows.length,
    d1StatementsApplied: statements,
    transientR2CaptureDeleted: true,
    rateLimitStateRestored: Boolean(state.rateLimitSnapshot)
      || (!inspection.user && inspection.oauthRows.length === 0),
    syntheticAccountAbsent: true,
    lateWriteBarrierPassed: quiescencePassed,
    temporaryMailRouteRemoved: state.temporaryMailRouteRemoved === true,
    sensitiveValuesRecorded: false,
  };
}

export function assertProductionLiveAuthCleanupEvidence(evidence, { buildSha } = {}) {
  invariant(evidence?.schemaVersion === 1 && evidence?.kind === LIVE_AUTH_CLEANUP_EVIDENCE_KIND, "Live auth cleanup evidence schema is invalid.");
  invariant(evidence?.result === "pass" && evidence?.release === "v1", "Live auth cleanup evidence did not pass.");
  invariant(evidence?.buildSha === normalizeBuildSha(buildSha), "Live auth cleanup evidence build SHA is invalid.");
  invariant(["absent", "unverified", "verified", "verified-onboarding"].includes(evidence?.priorAccountState), "Live auth cleanup account state is invalid.");
  invariant(Number.isSafeInteger(evidence?.oauthStateRowsDeleted) && evidence.oauthStateRowsDeleted >= 0 && evidence.oauthStateRowsDeleted <= 1, "Live auth cleanup OAuth count is invalid.");
  invariant(Number.isSafeInteger(evidence?.d1StatementsApplied) && evidence.d1StatementsApplied > 0, "Live auth cleanup statement count is invalid.");
  invariant(evidence?.transientR2CaptureDeleted === true, "Live auth cleanup did not delete the R2 capture.");
  invariant(evidence?.rateLimitStateRestored === true, "Live auth cleanup did not restore rate limits.");
  invariant(evidence?.syntheticAccountAbsent === true, "Live auth cleanup did not prove account absence.");
  invariant(evidence?.lateWriteBarrierPassed === true, "Live auth cleanup did not prove the late-write barrier.");
  invariant(evidence?.temporaryMailRouteRemoved === true, "Live auth cleanup did not prove temporary mail-route removal.");
  invariant(evidence?.sensitiveValuesRecorded === false, "Live auth cleanup evidence recorded sensitive data.");
  invariant(!/@|actionHeader|cookie|password|token["':=]|oauthState["':=]/i.test(JSON.stringify(evidence)), "Live auth cleanup evidence contains a forbidden value.");
  return true;
}

async function writeEvidence(path, evidence) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(evidence, null, 2) + "\n", "utf8");
}

async function cli() {
  const command = process.argv[2];
  if (command === "prepare") {
    console.log(JSON.stringify(await prepareProductionLiveAuthSmoke()));
    return;
  }
  if (command === "run") {
    const privateState = await readPrivateState();
    const queryD1 = createD1Query();
    await preflightD1Cleanup(privateState.state, queryD1);
    await preflightR2Cleanup(privateState.state);
    await snapshotRateLimits(privateState.state, queryD1);
    await persistPrivateState(privateState.state, privateState.path);
    const evidence = await verifyProductionLiveAuthFlow({
      state: privateState.state,
      secret: process.env.AZYLGO_RELEASE_SMOKE_SECRET,
      readCapture: (state, { phase } = {}) => readRemoteCaptureWithRetry(state, phase === "initial"
        ? { attempts: INITIAL_CAPTURE_ATTEMPTS, returnNullOnDeadline: true }
        : { attempts: RETRIED_CAPTURE_ATTEMPTS }),
      persistState: (state) => persistPrivateState(state, privateState.path),
      persistSession: async (cookie) => {
        privateState.state.sessionCookie = cookie;
        await persistPrivateState(privateState.state, privateState.path);
      },
    });
    privateState.state.flowPassed = true;
    await persistPrivateState(privateState.state, privateState.path);
    await writeEvidence(evidencePath("flow"), evidence);
    console.log(JSON.stringify(evidence));
    return;
  }
  if (command === "quiesce") {
    console.log(JSON.stringify(await quiesceProductionLiveAuthSmoke()));
    return;
  }
  if (command === "cleanup") {
    const privateState = await readPrivateState();
    const evidence = await cleanupProductionLiveAuthSmoke({
      state: privateState.state,
      secret: process.env.AZYLGO_RELEASE_SMOKE_SECRET,
      queryD1: createD1Query(),
      deleteCapture: (state) => deleteRemoteCapture(state),
    });
    assertProductionLiveAuthCleanupEvidence(evidence, { buildSha: privateState.state.buildSha });
    await writeEvidence(evidencePath("cleanup"), evidence);
    await unlink(privateState.path);
    console.log(JSON.stringify(evidence));
    return;
  }
  if (command === "recover") {
    const privateState = await readPrivateState();
    const evidence = await cleanupProductionLiveAuthSmoke({
      state: privateState.state,
      secret: process.env.AZYLGO_RELEASE_SMOKE_SECRET,
      queryD1: createD1Query(),
      deleteCapture: (state) => deleteRemoteCapture(state),
      allowPreviouslyCleaned: true,
    });
    assertProductionLiveAuthCleanupEvidence(evidence, { buildSha: privateState.state.buildSha });
    await writeEvidence(
      insideRunnerTemp(
        `${process.env.RUNNER_TEMP}/azylgo-release-evidence/live-auth-recovery.json`,
        process.env,
        "The live auth recovery evidence path",
      ),
      { ...evidence, kind: "azylgo-production-live-auth-recovery" },
    );
    await unlink(privateState.path);
    console.log(JSON.stringify({ ...evidence, kind: "azylgo-production-live-auth-recovery" }));
    return;
  }
  throw new Error("Use prepare, run, quiesce, cleanup, or recover for the production live auth verifier.");
}

const invoked = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (invoked === import.meta.url) {
  cli().catch((error) => {
    console.error(error instanceof Error ? error.message : "Production live auth verification failed.");
    process.exitCode = 1;
  });
}

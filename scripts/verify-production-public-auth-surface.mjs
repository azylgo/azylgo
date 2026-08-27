import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

export const PUBLIC_AUTH_ORIGIN = "https://azylgo.pl";
export const PUBLIC_AUTH_MAX_BODY_BYTES = 1_500_000;
export const PUBLIC_AUTH_TIMEOUT_MS = 20_000;

export const PUBLIC_AUTH_CHECKS = Object.freeze([
  "registration-polish-account-form",
  "registration-password-autocomplete",
  "registration-password-reveal",
  "google-control-configured",
  "apple-control-configured",
  "social-start-post-skipped-no-mutation",
  "verification-no-provider-shortcut",
  "onboarding-redirects-to-login",
  "onboarding-protected-ui-not-rendered",
]);

const PROVIDER_SHORTCUT_PATTERN = /(?:gmail|mail\.google\.com|outlook|proton(?:\.me|mail)|icloud|yahoo)/i;
const PROTECTED_ONBOARDING_MARKERS = [
  /id=["']account-mode-title["']/i,
  /name=["']accountMode["']/i,
  /id=["']intake-r1-title["']/i,
  /name=["']currentLocation["']/i,
  /name=["']protectionStatus["']/i,
];

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function normalizeText(value) {
  return String(value)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;|&#38;/gi, "&")
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function attribute(tag, name) {
  const match = String(tag).match(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "i"));
  return match?.[2] ?? null;
}

function hasClass(tag, className) {
  return (attribute(tag, "class") ?? "").split(/\s+/).includes(className);
}

function inputTags(html) {
  return [...String(html).matchAll(/<input\b[^>]*>/gi)].map((match) => match[0]);
}

function buttonElements(html) {
  return [...String(html).matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/gi)].map((match) => ({
    html: match[0],
    openingTag: match[0].match(/^<button\b[^>]*>/i)?.[0] ?? "",
    text: normalizeText(match[0]),
  }));
}

function isInput(input, expected) {
  return Object.entries(expected).every(([name, value]) => attribute(input, name) === value);
}

function assertHtmlResponse(response, label) {
  invariant(response.status === 200, `${label} returned HTTP ${response.status}, expected 200.`);
  const contentType = response.headers.get("content-type") ?? "";
  invariant(/text\/html/i.test(contentType), `${label} did not return HTML.`);
}

async function readBodyBounded(response, maxBodyBytes) {
  const declaredLength = Number(response.headers.get("content-length") ?? "0");
  invariant(
    !Number.isFinite(declaredLength) || declaredLength <= maxBodyBytes,
    `Public auth response exceeds the ${maxBodyBytes}-byte body limit.`,
  );

  if (!response.body) return { body: "", bytes: 0 };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      invariant(bytes <= maxBodyBytes, `Public auth response exceeds the ${maxBodyBytes}-byte body limit.`);
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return { body, bytes };
}

async function getPublicPage({ fetchImpl, origin, path, timeoutMs, maxBodyBytes }) {
  const url = new URL(path, origin);
  invariant(url.origin === origin, "Public auth smoke target escaped the canonical origin.");
  const response = await fetchImpl(url, {
    method: "GET",
    redirect: "manual",
    headers: {
      accept: "text/html,application/xhtml+xml",
      "accept-language": "pl-PL,pl;q=0.9",
      "cache-control": "no-cache",
      "user-agent": "AzylGo public auth release verifier",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const { body, bytes } = await readBodyBounded(response, maxBodyBytes);
  return { response, body, bytes };
}

function assertRegistration(html) {
  const text = normalizeText(html);
  invariant(/Utwórz konto AzylGo/i.test(text), "Polish registration heading is missing.");
  invariant(/Utwórz konto/i.test(text), "Polish registration CTA is missing.");
  invariant(/<form\b[^>]*class=["'][^"']*\bauth-form\b[^"']*["']/i.test(html), "Account form is missing.");

  const inputs = inputTags(html);
  invariant(inputs.some((input) => isInput(input, {
    name: "email",
    type: "email",
    autocomplete: "email",
  })), "Registration e-mail autocomplete is missing.");
  invariant(inputs.some((input) => isInput(input, {
    name: "password",
    type: "password",
    autocomplete: "new-password",
  })), "Registration password autocomplete is missing.");
  invariant(inputs.some((input) => isInput(input, {
    name: "password-confirmation",
    type: "password",
    autocomplete: "new-password",
  })), "Registration password confirmation autocomplete is missing.");

  const buttons = buttonElements(html);
  invariant(buttons.some(({ openingTag, text: buttonText }) => (
    hasClass(openingTag, "auth-password-toggle")
    && attribute(openingTag, "type") === "button"
    && /Pokaż hasło/i.test(buttonText)
  )), "Password reveal control is missing.");
  for (const provider of ["Google", "Apple"]) {
    invariant(buttons.some(({ openingTag, text: buttonText }) => (
      hasClass(openingTag, "auth-social-button")
      && attribute(openingTag, "type") === "button"
      && new RegExp(`Kontynuuj z ${provider}`, "i").test(buttonText)
    )), `${provider} sign-in control is not configured on the live registration page.`);
  }
  invariant(buttons.some(({ openingTag, text: buttonText }) => (
    attribute(openingTag, "type") === "submit"
    && /Utwórz konto/i.test(buttonText)
  )), "Polish account creation submit button is missing.");
}

function assertVerificationPage(html) {
  const text = normalizeText(html);
  invariant(/Nie można użyć tego linku/i.test(text), "Polish verification error state is missing.");
  const interactiveElements = [
    ...String(html).matchAll(/<(?:a|button)\b[^>]*>[\s\S]*?<\/(?:a|button)>/gi),
  ].map((match) => match[0]);
  invariant(
    !interactiveElements.some((element) => PROVIDER_SHORTCUT_PATTERN.test(element)),
    "Verification page exposes a provider-specific mailbox shortcut.",
  );
}

function safeLoginDestination(value, origin) {
  let destination;
  try {
    destination = new URL(value, origin);
  } catch {
    return null;
  }
  if (
    destination.origin !== origin
    || destination.pathname !== "/logowanie"
    || destination.searchParams.get("returnTo") !== "/onboarding"
    || [...destination.searchParams.keys()].some((key) => key !== "returnTo")
  ) {
    return null;
  }
  return destination;
}

function frameworkRedirectDestination(html, origin) {
  const normalized = String(html)
    .replace(/&amp;|&#38;/gi, "&")
    .replace(/\\u0026/gi, "&")
    .replace(/\\u003d/gi, "=")
    .replace(/\\\//g, "/");
  const match = normalized.match(/\/logowanie\?returnTo=%2Fonboarding/i);
  return match ? safeLoginDestination(match[0], origin) : null;
}

function assertOnboardingGate({ response, html, origin }) {
  for (const marker of PROTECTED_ONBOARDING_MARKERS) {
    invariant(!marker.test(html), "Unauthenticated onboarding rendered protected mode or intake UI.");
  }

  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("location");
    invariant(location, "Unauthenticated onboarding redirect is missing Location.");
    invariant(safeLoginDestination(location, origin), "Unauthenticated onboarding redirect is unsafe.");
    return "http-redirect";
  }

  invariant(response.status === 200, `Unauthenticated onboarding returned unexpected HTTP ${response.status}.`);
  invariant(
    frameworkRedirectDestination(html, origin),
    "Unauthenticated onboarding did not expose a safe framework redirect to login.",
  );
  return "framework-redirect";
}

export function assertProductionPublicAuthSurfaceEvidence(evidence, {
  buildSha,
  release = "v1",
} = {}) {
  const expectedBuildSha = String(buildSha ?? "").trim().toLowerCase();
  invariant(/^[a-f0-9]{40}$/.test(expectedBuildSha), "Expected production build SHA is invalid.");
  invariant(evidence?.schemaVersion === 1, "Public auth evidence schema is invalid.");
  invariant(evidence?.kind === "azylgo-production-public-auth-surface-smoke", "Public auth evidence kind is invalid.");
  invariant(evidence?.result === "pass", "Public auth evidence did not pass.");
  invariant(evidence?.release === release, "Public auth evidence release is invalid.");
  invariant(evidence?.buildSha === expectedBuildSha, "Public auth evidence build SHA is invalid.");
  invariant(evidence?.origin === PUBLIC_AUTH_ORIGIN, "Public auth evidence origin is invalid.");
  invariant(
    JSON.stringify(evidence?.checks) === JSON.stringify(PUBLIC_AUTH_CHECKS),
    "Public auth evidence checks are incomplete.",
  );
  invariant(evidence?.socialProviders?.google?.configuredFromServerRenderedControl === true, "Google live configuration evidence is missing.");
  invariant(evidence?.socialProviders?.apple?.configuredFromServerRenderedControl === true, "Apple live configuration evidence is missing.");
  invariant(evidence?.socialProviders?.google?.startEndpointProbe === "skipped-post-required", "Google mutation boundary is invalid.");
  invariant(evidence?.socialProviders?.apple?.startEndpointProbe === "skipped-post-required", "Apple mutation boundary is invalid.");
  invariant(evidence?.productionBoundary?.methodsUsed?.length === 1, "Public auth evidence method boundary is invalid.");
  invariant(evidence?.productionBoundary?.methodsUsed?.[0] === "GET", "Public auth evidence used a mutating method.");
  for (const key of [
    "accountsCreated",
    "emailsSent",
    "cookiesSent",
    "redirectsFollowed",
    "providerNavigation",
    "responseBodiesRecorded",
    "piiRecorded",
  ]) {
    invariant(evidence?.productionBoundary?.[key] === false, `Public auth evidence boundary ${key} is invalid.`);
  }
  return evidence;
}

export async function verifyProductionPublicAuthSurface({
  fetchImpl = globalThis.fetch,
  origin = PUBLIC_AUTH_ORIGIN,
  buildSha = process.env.AZYLGO_EXPECTED_BUILD_SHA || process.env.GITHUB_SHA,
  release = process.env.AZYLGO_PRODUCT_VERSION || "v1",
  timeoutMs = PUBLIC_AUTH_TIMEOUT_MS,
  maxBodyBytes = PUBLIC_AUTH_MAX_BODY_BYTES,
} = {}) {
  invariant(typeof fetchImpl === "function", "A fetch implementation is required.");
  invariant(origin === PUBLIC_AUTH_ORIGIN, "Public auth smoke is pinned to the canonical production origin.");
  const normalizedBuildSha = String(buildSha ?? "").trim().toLowerCase();
  invariant(/^[a-f0-9]{40}$/.test(normalizedBuildSha), "Expected production build SHA is invalid.");
  invariant(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 60_000, "Public auth timeout is invalid.");
  invariant(Number.isSafeInteger(maxBodyBytes) && maxBodyBytes > 0, "Public auth body limit is invalid.");

  const registration = await getPublicPage({
    fetchImpl,
    origin,
    path: "/rejestracja?lang=pl&returnTo=%2Fonboarding",
    timeoutMs,
    maxBodyBytes,
  });
  assertHtmlResponse(registration.response, "Registration page");
  assertRegistration(registration.body);

  const verification = await getPublicPage({
    fetchImpl,
    origin,
    path: "/potwierdz-email?lang=pl&returnTo=%2Fonboarding&error=invalid",
    timeoutMs,
    maxBodyBytes,
  });
  assertHtmlResponse(verification.response, "Verification page");
  assertVerificationPage(verification.body);

  const onboarding = await getPublicPage({
    fetchImpl,
    origin,
    path: "/onboarding",
    timeoutMs,
    maxBodyBytes,
  });
  const onboardingRedirectSemantics = assertOnboardingGate({
    response: onboarding.response,
    html: onboarding.body,
    origin,
  });

  const evidence = {
    schemaVersion: 1,
    kind: "azylgo-production-public-auth-surface-smoke",
    result: "pass",
    release,
    buildSha: normalizedBuildSha,
    origin,
    checks: [...PUBLIC_AUTH_CHECKS],
    probes: {
      registration: { status: registration.response.status, bytes: registration.bytes },
      verification: { status: verification.response.status, bytes: verification.bytes },
      onboarding: {
        status: onboarding.response.status,
        bytes: onboarding.bytes,
        redirectSemantics: onboardingRedirectSemantics,
      },
    },
    socialProviders: {
      google: {
        configuredFromServerRenderedControl: true,
        startEndpoint: "/api/auth/sign-in/social",
        startEndpointProbe: "skipped-post-required",
      },
      apple: {
        configuredFromServerRenderedControl: true,
        startEndpoint: "/api/auth/sign-in/social",
        startEndpointProbe: "skipped-post-required",
      },
    },
    productionBoundary: {
      methodsUsed: ["GET"],
      accountsCreated: false,
      emailsSent: false,
      cookiesSent: false,
      redirectsFollowed: false,
      providerNavigation: false,
      responseBodiesRecorded: false,
      piiRecorded: false,
    },
  };
  return assertProductionPublicAuthSurfaceEvidence(evidence, {
    buildSha: normalizedBuildSha,
    release,
  });
}

async function main() {
  const evidence = await verifyProductionPublicAuthSurface();
  const evidencePath = process.env.AZYLGO_PUBLIC_AUTH_SMOKE_EVIDENCE_PATH?.trim();
  if (evidencePath) {
    await mkdir(dirname(evidencePath), { recursive: true });
    await writeFile(evidencePath, JSON.stringify(evidence, null, 2) + "\n", "utf8");
  }
  console.log(JSON.stringify(evidence));
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

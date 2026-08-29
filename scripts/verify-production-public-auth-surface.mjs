import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

export const PUBLIC_AUTH_ORIGIN = "https://azylgo.pl";
export const PUBLIC_AUTH_MAX_BODY_BYTES = 1_500_000;
export const PUBLIC_AUTH_TIMEOUT_MS = 20_000;

const PUBLIC_AUTH_PROBE_NAMES = Object.freeze([
  "homepage",
  "privacy",
  "registration",
  "login",
  "verification",
  "onboarding",
]);
const PUBLIC_AUTH_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export const PUBLIC_AUTH_CHECKS = Object.freeze([
  "homepage-privacy-policy-linked",
  "privacy-policy-public-google-disclosure",
  "registration-polish-account-form",
  "login-polish-account-form",
  "registration-password-autocomplete",
  "login-password-autocomplete",
  "registration-password-reveal",
  "login-password-reveal",
  "google-only-controls-configured",
  "apple-controls-absent",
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

function exactObjectKeys(value, expectedKeys) {
  return Boolean(value)
    && typeof value === "object"
    && !Array.isArray(value)
    && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expectedKeys].sort());
}

function validProbeBytes(value, { allowZero = false } = {}) {
  return Number.isSafeInteger(value)
    && value <= PUBLIC_AUTH_MAX_BODY_BYTES
    && (allowZero ? value >= 0 : value > 0);
}

function assertHtmlProbe(probes, name) {
  const probe = probes[name];
  invariant(
    exactObjectKeys(probe, ["status", "bytes"]),
    `Public auth ${name} probe shape is invalid.`,
  );
  invariant(probe.status === 200, `Public auth ${name} probe status is invalid.`);
  invariant(validProbeBytes(probe.bytes), `Public auth ${name} probe byte count is invalid.`);
}

function assertOnboardingProbe(probe) {
  invariant(
    exactObjectKeys(probe, ["status", "bytes", "redirectSemantics"]),
    "Public auth onboarding probe shape is invalid.",
  );
  invariant(
    probe.redirectSemantics === "http-redirect"
      || probe.redirectSemantics === "framework-redirect",
    "Public auth onboarding redirect semantics are invalid.",
  );
  if (probe.redirectSemantics === "http-redirect") {
    invariant(
      PUBLIC_AUTH_REDIRECT_STATUSES.has(probe.status),
      "Public auth onboarding status conflicts with HTTP redirect semantics.",
    );
    invariant(
      validProbeBytes(probe.bytes, { allowZero: true }),
      "Public auth onboarding probe byte count is invalid.",
    );
    return;
  }
  invariant(
    probe.status === 200,
    "Public auth onboarding status conflicts with framework redirect semantics.",
  );
  invariant(validProbeBytes(probe.bytes), "Public auth onboarding probe byte count is invalid.");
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

function assertGoogleOnlySocialControl(buttons, label) {
  const socialButtons = buttons.filter(({ openingTag }) => hasClass(openingTag, "auth-social-button"));
  invariant(
    !socialButtons.some(({ text }) => /Apple/i.test(text)),
    `${label} exposes an unsupported Apple sign-in control.`,
  );
  invariant(
    socialButtons.length === 1,
    `${label} must render exactly one social sign-in control.`,
  );
  invariant(
    attribute(socialButtons[0].openingTag, "type") === "button"
      && /^Kontynuuj z Google$/i.test(socialButtons[0].text),
    `${label} Google sign-in control is not configured.`,
  );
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
  assertGoogleOnlySocialControl(buttons, "Registration page");
  invariant(buttons.some(({ openingTag, text: buttonText }) => (
    attribute(openingTag, "type") === "submit"
    && /Utwórz konto/i.test(buttonText)
  )), "Polish account creation submit button is missing.");
}

function assertLogin(html) {
  const text = normalizeText(html);
  invariant(/Zaloguj się do AzylGo/i.test(text), "Polish login heading is missing.");
  invariant(/Zaloguj się/i.test(text), "Polish login CTA is missing.");
  invariant(/<form\b[^>]*class=["'][^"']*\bauth-form\b[^"']*["']/i.test(html), "Login form is missing.");

  const inputs = inputTags(html);
  invariant(inputs.some((input) => isInput(input, {
    name: "email",
    type: "email",
    autocomplete: "email",
  })), "Login e-mail autocomplete is missing.");
  invariant(inputs.some((input) => isInput(input, {
    name: "password",
    type: "password",
    autocomplete: "current-password",
  })), "Login password autocomplete is missing.");

  const buttons = buttonElements(html);
  invariant(buttons.some(({ openingTag, text: buttonText }) => (
    hasClass(openingTag, "auth-password-toggle")
    && attribute(openingTag, "type") === "button"
    && /Pokaż hasło/i.test(buttonText)
  )), "Login password reveal control is missing.");
  assertGoogleOnlySocialControl(buttons, "Login page");
  invariant(buttons.some(({ openingTag, text: buttonText }) => (
    attribute(openingTag, "type") === "submit"
    && /Zaloguj się/i.test(buttonText)
  )), "Polish login submit button is missing.");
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

function assertHomepagePrivacyLink(html) {
  const text = normalizeText(html);
  invariant(
    /<a\b[^>]*href=["']\/polityka-prywatnosci["'][^>]*>/i.test(html),
    "Homepage does not link to the canonical privacy policy.",
  );
  invariant(/Polityka prywatności/i.test(text), "Homepage privacy-policy label is missing.");
}

function assertPrivacyPolicy(html) {
  const text = normalizeText(html);
  invariant(/Polityka prywatności AzylGo/i.test(text), "Privacy-policy heading is missing.");
  invariant(/admin@azylgo\.pl/i.test(text), "Privacy-policy contact is missing.");
  invariant(
    /openid[\s,]+email[\s\S]*profile/i.test(text),
    "Privacy policy does not disclose the Google identity scopes.",
  );
  invariant(
    /Nie uzyskujemy dostępu do Gmaila, Dysku Google ani kontaktów/i.test(text),
    "Privacy policy does not disclose the Google data-access boundary.",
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

  if (PUBLIC_AUTH_REDIRECT_STATUSES.has(response.status)) {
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
  invariant(
    exactObjectKeys(evidence?.probes, PUBLIC_AUTH_PROBE_NAMES),
    "Public auth evidence probe set is invalid.",
  );
  for (const name of PUBLIC_AUTH_PROBE_NAMES.slice(0, -1)) {
    assertHtmlProbe(evidence.probes, name);
  }
  assertOnboardingProbe(evidence.probes.onboarding);
  const providerKeys = Object.keys(evidence?.socialProviders ?? {});
  invariant(
    providerKeys.length === 1 && providerKeys[0] === "google",
    "Public auth evidence provider set must be exactly Google.",
  );
  invariant(
    JSON.stringify(evidence?.socialProviders?.google?.configuredFromServerRenderedControls)
      === JSON.stringify(["registration", "login"]),
    "Google live configuration evidence is incomplete.",
  );
  invariant(evidence?.socialProviders?.google?.startEndpointProbe === "skipped-post-required", "Google mutation boundary is invalid.");
  invariant(
    JSON.stringify(evidence?.unsupportedProvidersAbsent) === JSON.stringify(["apple"]),
    "Unsupported-provider absence evidence is invalid.",
  );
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

  const homepage = await getPublicPage({
    fetchImpl,
    origin,
    path: "/?lang=pl",
    timeoutMs,
    maxBodyBytes,
  });
  assertHtmlResponse(homepage.response, "Homepage");
  assertHomepagePrivacyLink(homepage.body);

  const privacy = await getPublicPage({
    fetchImpl,
    origin,
    path: "/polityka-prywatnosci",
    timeoutMs,
    maxBodyBytes,
  });
  assertHtmlResponse(privacy.response, "Privacy policy");
  assertPrivacyPolicy(privacy.body);

  const registration = await getPublicPage({
    fetchImpl,
    origin,
    path: "/rejestracja?lang=pl&returnTo=%2Fonboarding",
    timeoutMs,
    maxBodyBytes,
  });
  assertHtmlResponse(registration.response, "Registration page");
  assertRegistration(registration.body);

  const login = await getPublicPage({
    fetchImpl,
    origin,
    path: "/logowanie?lang=pl&returnTo=%2Fonboarding",
    timeoutMs,
    maxBodyBytes,
  });
  assertHtmlResponse(login.response, "Login page");
  assertLogin(login.body);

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
      homepage: { status: homepage.response.status, bytes: homepage.bytes },
      privacy: { status: privacy.response.status, bytes: privacy.bytes },
      registration: { status: registration.response.status, bytes: registration.bytes },
      login: { status: login.response.status, bytes: login.bytes },
      verification: { status: verification.response.status, bytes: verification.bytes },
      onboarding: {
        status: onboarding.response.status,
        bytes: onboarding.bytes,
        redirectSemantics: onboardingRedirectSemantics,
      },
    },
    socialProviders: {
      google: {
        configuredFromServerRenderedControls: ["registration", "login"],
        startEndpoint: "/api/auth/sign-in/social",
        startEndpointProbe: "skipped-post-required",
      },
    },
    unsupportedProvidersAbsent: ["apple"],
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

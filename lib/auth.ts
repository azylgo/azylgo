import { env, waitUntil } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { authR1Messages } from "../app/content/auth-r1";
import { unverifiedAccountDeletionPlugin } from "./unverified-account-deletion";
import { verifiedAccountDeletionPlugin } from "./verified-account-deletion";
import {
  matchAzylGoLocale,
  parseAcceptLanguage,
  resolveAzylGoLocalePreferences,
  type AzylGoLocale,
} from "./azylgo-locale";

type AuthRuntimeEnv = CloudflareEnv & {
  DB?: D1Database;
  BUCKET?: R2Bucket;
  BETTER_AUTH_SECRET?: string;
  BREVO_API_KEY?: string;
  AUTH_EMAIL_FROM?: string;
  AUTH_EMAIL_FROM_NAME?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APPLE_CLIENT_ID?: string;
  APPLE_CLIENT_SECRET?: string;
};

const AUTH_HOSTS = [
  "azylgo.pl",
  "app.azylgo.pl",
  "admin.azylgo.pl",
  "localhost",
  "127.0.0.1",
] as const;

const TRUSTED_ORIGINS = [
  "https://azylgo.pl",
  "https://app.azylgo.pl",
  "https://admin.azylgo.pl",
  "http://localhost:*",
  "http://127.0.0.1:*",
] as const;

function runtimeEnv(): AuthRuntimeEnv {
  return env as AuthRuntimeEnv;
}

export function authLocaleSigningSecret() {
  const secret = runtimeEnv().BETTER_AUTH_SECRET;
  return secret && secret.length >= 32 ? secret : null;
}

export function authRuntimeAvailable(): boolean {
  const runtime = runtimeEnv();
  return Boolean(runtime.DB && authLocaleSigningSecret());
}

export type AuthSocialProviderAvailability = {
  google: boolean;
  apple: boolean;
};

function completeCredentialPair(clientId?: string, clientSecret?: string) {
  return Boolean(clientId?.trim() && clientSecret?.trim());
}

export function authSocialProviderAvailability(): AuthSocialProviderAvailability {
  const runtime = runtimeEnv();
  return {
    google: completeCredentialPair(runtime.GOOGLE_CLIENT_ID, runtime.GOOGLE_CLIENT_SECRET),
    apple: completeCredentialPair(runtime.APPLE_CLIENT_ID, runtime.APPLE_CLIENT_SECRET),
  };
}

function accountInternalName() {
  const id = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return "acct_" + id;
}

function localeFromEmailUrl(value: string): AzylGoLocale | null {
  const pending = [value];
  const visited = new Set<string>();

  while (pending.length && visited.size < 6) {
    const candidate = pending.shift();
    if (!candidate || candidate.length > 4096 || visited.has(candidate)) continue;
    visited.add(candidate);

    try {
      const parsed = new URL(candidate, "https://azylgo.pl");
      const direct = matchAzylGoLocale(parsed.searchParams.get("lang"));
      if (direct) return direct;
      for (const key of ["callbackURL", "redirectTo", "returnTo"]) {
        const nested = parsed.searchParams.get(key);
        if (nested) pending.push(nested);
      }
    } catch {
      // Untrusted callback fragments never become mail content on their own.
    }
  }
  return null;
}

function emailLocale(url: string, request?: Request): AzylGoLocale {
  const fromUrl = localeFromEmailUrl(url);
  if (fromUrl) return fromUrl;
  return resolveAzylGoLocalePreferences(
    parseAcceptLanguage(request?.headers.get("accept-language")),
  ).locale;
}

type EmailKind = "verification" | "reset";

function emailText(kind: EmailKind, locale: AzylGoLocale, url: string) {
  const copy = authR1Messages(locale).email;
  if (kind === "verification") {
    return [
      copy.verificationIntro,
      "",
      copy.verificationAction + ":",
      url,
      "",
      copy.verificationExpiry,
      "",
      copy.ignore,
    ].join("\n");
  }
  return [
    copy.resetIntro,
    "",
    copy.resetAction + ":",
    url,
    "",
    copy.resetExpiry,
    "",
    copy.ignore,
  ].join("\n");
}

type EmailRuntime = {
  apiKey: string;
  from: string;
  fromName: string;
};

function emailRuntime(): EmailRuntime {
  const runtime = runtimeEnv();
  if (!runtime.BREVO_API_KEY || !runtime.AUTH_EMAIL_FROM) {
    console.error("auth.email.configuration_missing");
    throw new Error("AUTH_EMAIL_UNAVAILABLE");
  }
  return {
    apiKey: runtime.BREVO_API_KEY,
    from: runtime.AUTH_EMAIL_FROM,
    fromName: runtime.AUTH_EMAIL_FROM_NAME?.trim() || "AzylGo",
  };
}

class EmailDeliveryError extends Error {
  readonly deliveryStatus: string;

  constructor(status: string) {
    super("AUTH_EMAIL_DELIVERY_FAILED");
    this.name = "EmailDeliveryError";
    this.deliveryStatus = status;
  }
}

async function deliverEmail({
  runtime,
  kind,
  to,
  url,
  locale,
}: {
  runtime: EmailRuntime;
  kind: EmailKind;
  to: string;
  url: string;
  locale: AzylGoLocale;
}) {
  const copy = authR1Messages(locale).email;
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      accept: "application/json",
      "api-key": runtime.apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      sender: { email: runtime.from, name: runtime.fromName },
      to: [{ email: to, contactPixelTrackingConsent: false }],
      subject: kind === "verification" ? copy.verificationSubject : copy.resetSubject,
      textContent: emailText(kind, locale, url),
      headers: {
        "X-Mailin-track-clicks": "0",
        "X-Mailin-track-opens": "0",
      },
    }),
  });

  if (!response.ok) {
    throw new EmailDeliveryError(String(response.status));
  }
}

async function scheduleEmail(
  kind: EmailKind,
  data: { user: { email: string }; url: string },
  request?: Request,
) {
  const runtime = emailRuntime();
  const delivery = deliverEmail({
    runtime,
    kind,
    to: data.user.email,
    url: data.url,
    locale: emailLocale(data.url, request),
  }).catch((error: unknown) => {
    const status = error instanceof EmailDeliveryError ? error.deliveryStatus : "network";
    console.error("auth.email.delivery_failed", { kind, status });
    throw error;
  });

  try {
    waitUntil(delivery);
  } catch {
    await delivery;
  }
}

function createAuth(database: D1Database, secret: string) {
  const runtime = runtimeEnv();
  const socialProviders = authSocialProviderAvailability();

  return betterAuth({
    appName: "AzylGo",
    database,
    secret,
    baseURL: {
      allowedHosts: [...AUTH_HOSTS],
      protocol: "auto",
    },
    trustedOrigins: [...TRUSTED_ORIGINS],
    socialProviders: {
      google: {
        clientId: runtime.GOOGLE_CLIENT_ID?.trim() ?? "",
        clientSecret: runtime.GOOGLE_CLIENT_SECRET?.trim() ?? "",
        enabled: socialProviders.google,
      },
      apple: {
        clientId: runtime.APPLE_CLIENT_ID?.trim() ?? "",
        clientSecret: runtime.APPLE_CLIENT_SECRET?.trim() ?? "",
        enabled: socialProviders.apple,
      },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      autoSignIn: false,
      requireEmailVerification: true,
      resetPasswordTokenExpiresIn: 60 * 30,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async (data, request) => {
        await scheduleEmail("reset", data, request);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60 * 24,
      sendVerificationEmail: async (data, request) => {
        await scheduleEmail("verification", data, request);
      },
    },
    user: {
      deleteUser: {
        // The built-in endpoint cannot honor the 16-minute R2 quiescence
        // barrier. Verified deletion is exclusively handled by the plugin.
        enabled: false,
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => ({
            data: {
              ...user,
              name: accountInternalName(),
            },
          }),
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      freshAge: 60 * 30,
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-in/social": { window: 60, max: 10 },
        "/sign-up/email": { window: 600, max: 5 },
        "/send-verification-email": { window: 900, max: 3 },
        "/request-password-reset": { window: 900, max: 3 },
        "/reset-password": { window: 900, max: 5 },
        "/delete-unverified-user": { window: 600, max: 5 },
        "/request-account-deletion": { window: 600, max: 3 },
      },
    },
    advanced: {
      cookiePrefix: "azylgo",
      database: { generateId: "uuid" },
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
        ipv6Subnet: 64,
      },
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      },
    },
    logger: {
      level: "warn",
      log(level) {
        const method = level === "error" ? "error" : "warn";
        console[method]("auth.runtime", { level });
      },
    },
    plugins: [
      unverifiedAccountDeletionPlugin(database),
      verifiedAccountDeletionPlugin({
        database,
        bucket: runtimeEnv().BUCKET ?? null,
      }),
    ],
    telemetry: { enabled: false },
  });
}

type AuthInstance = ReturnType<typeof createAuth>;

let authSchemaReady = false;

export function getAuth(): AuthInstance {
  const runtime = runtimeEnv();
  const database = runtime.DB;
  const secret = authLocaleSigningSecret();
  if (!database) throw new Error("Brak bezpiecznego magazynu danych DB.");
  if (!secret) throw new Error("Brak bezpiecznego klucza sesji BETTER_AUTH_SECRET.");

  // A D1-backed Better Auth instance must be created from the binding that
  // belongs to the current Worker request. Caching the instance at module
  // scope can retain request-bound I/O state across reused isolates.
  return createAuth(database, secret);
}

export async function ensureAuthReady() {
  const auth = getAuth();
  if (!authSchemaReady) {
    const { runMigrations } = await getMigrations(auth.options);
    await runMigrations();
    authSchemaReady = true;
  }
  return auth;
}

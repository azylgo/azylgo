import { env } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";

type AuthRuntimeEnv = CloudflareEnv & {
  DB?: D1Database;
  BETTER_AUTH_SECRET?: string;
};

const AUTH_HOSTS = [
  "azylgo.pl",
  "www.azylgo.pl",
  "app.azylgo.pl",
  "azylgo.viachaslaupanasiuk95.workers.dev",
  "azylgo-landing.viachaslaupanasiuk95.chatgpt.site",
  "azylgo-app.panasiuk95.chatgpt.site",
  "localhost",
  "127.0.0.1",
] as const;

const TRUSTED_ORIGINS = [
  "https://azylgo.pl",
  "https://www.azylgo.pl",
  "https://app.azylgo.pl",
  "https://azylgo.viachaslaupanasiuk95.workers.dev",
  "https://azylgo-landing.viachaslaupanasiuk95.chatgpt.site",
  "https://azylgo-app.panasiuk95.chatgpt.site",
  "http://localhost:*",
  "http://127.0.0.1:*",
] as const;

function runtimeEnv(): AuthRuntimeEnv {
  return env as AuthRuntimeEnv;
}

export function authRuntimeAvailable(): boolean {
  const runtime = runtimeEnv();
  return Boolean(runtime.DB && runtime.BETTER_AUTH_SECRET && runtime.BETTER_AUTH_SECRET.length >= 32);
}

function createAuth(database: D1Database, secret: string) {
  return betterAuth({
    appName: "AzylGo",
    database,
    secret,
    baseURL: {
      allowedHosts: [...AUTH_HOSTS],
      protocol: "auto",
    },
    trustedOrigins: [...TRUSTED_ORIGINS],
    emailAndPassword: {
      enabled: true,
      disableSignUp: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      autoSignIn: true,
      revokeSessionsOnPasswordReset: true,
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
        "/sign-up/email": { window: 600, max: 5 },
        "/request-password-reset": { window: 900, max: 3 },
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
    telemetry: { enabled: false },
  });
}

type AuthInstance = ReturnType<typeof createAuth>;

let authSchemaReady = false;

export function getAuth(): AuthInstance {
  const runtime = runtimeEnv();
  const database = runtime.DB;
  const secret = runtime.BETTER_AUTH_SECRET;
  if (!database) throw new Error("Brak bezpiecznego magazynu danych DB.");
  if (!secret || secret.length < 32) {
    throw new Error("Brak bezpiecznego klucza sesji BETTER_AUTH_SECRET.");
  }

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

import { authR1Messages } from "../app/content/auth-r1";
import { AZYLGO_LOCALE_META, type AzylGoLocale } from "./azylgo-locale";
import { releaseSmokeEmailHeaders } from "./release-smoke-protocol";

export type AuthEmailKind = "verification" | "reset";

export const AUTH_EMAIL_FROM = {
  name: "AzylGo",
  email: "no-reply@auth.azylgo.pl",
} as const;

const AUTH_EMAIL_PRODUCTION_HOST = "azylgo.pl";

const AUTH_EMAIL_LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const MAX_AUTH_EMAIL_URL_LENGTH = 4096;

export class AuthEmailDeliveryError extends Error {
  readonly code: string;

  constructor(code: string) {
    super("AUTH_EMAIL_DELIVERY_FAILED");
    this.name = "AuthEmailDeliveryError";
    this.code = code;
  }
}

function invalidActionUrl(): never {
  throw new AuthEmailDeliveryError("E_INVALID_ACTION_URL");
}

export function validateAuthEmailActionUrl(value: string, request?: Request): string {
  if (
    typeof value !== "string"
    || value.length === 0
    || value.length > MAX_AUTH_EMAIL_URL_LENGTH
    || /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return invalidActionUrl();
  }

  let actionUrl: URL;
  try {
    actionUrl = new URL(value);
  } catch {
    return invalidActionUrl();
  }

  if (
    actionUrl.username
    || actionUrl.password
    || actionUrl.href.length > MAX_AUTH_EMAIL_URL_LENGTH
  ) {
    return invalidActionUrl();
  }

  if (actionUrl.hostname === AUTH_EMAIL_PRODUCTION_HOST) {
    if (actionUrl.protocol !== "https:" || actionUrl.port !== "") {
      return invalidActionUrl();
    }
    return actionUrl.href;
  }

  if (
    actionUrl.protocol !== "http:"
    || !AUTH_EMAIL_LOCAL_HOSTS.has(actionUrl.hostname)
    || !request
  ) {
    return invalidActionUrl();
  }

  try {
    const requestUrl = new URL(request.url);
    if (
      !AUTH_EMAIL_LOCAL_HOSTS.has(requestUrl.hostname)
      || requestUrl.protocol !== "http:"
      || requestUrl.origin !== actionUrl.origin
    ) {
      return invalidActionUrl();
    }
  } catch {
    return invalidActionUrl();
  }

  return actionUrl.href;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case "\"": return "&quot;";
      default: return "&#39;";
    }
  });
}

export function renderAuthEmail(
  kind: AuthEmailKind,
  locale: AzylGoLocale,
  actionUrl: string,
): Pick<EmailMessageBuilder, "subject" | "text" | "html" | "headers"> {
  const copy = authR1Messages(locale).email;
  const meta = AZYLGO_LOCALE_META[locale];
  const subject = kind === "verification"
    ? copy.verificationSubject
    : copy.resetSubject;
  const intro = kind === "verification"
    ? copy.verificationIntro
    : copy.resetIntro;
  const action = kind === "verification"
    ? copy.verificationAction
    : copy.resetAction;
  const expiry = kind === "verification"
    ? copy.verificationExpiry
    : copy.resetExpiry;
  const text = [
    intro,
    "",
    action + ":",
    actionUrl,
    "",
    expiry,
    "",
    copy.ignore,
  ].join("\n");
  const textAlign = meta.direction === "rtl" ? "right" : "left";

  const html = `<!doctype html>
<html lang="${escapeHtml(meta.htmlLang)}" dir="${meta.direction}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;color:#0b1f35;direction:${meta.direction};text-align:${textAlign};">
<div role="article" aria-label="${escapeHtml(subject)}" style="max-width:640px;margin:0 auto;padding:32px 20px;font-family:Arial,sans-serif;line-height:1.6;">
<div style="background:#ffffff;border:1px solid #d8e1ea;border-radius:16px;padding:32px;">
<p style="margin:0 0 24px;font-size:20px;font-weight:700;color:#0b1f35;">AzylGo</p>
<h1 style="margin:0 0 16px;font-size:28px;line-height:1.25;color:#0b1f35;">${escapeHtml(subject)}</h1>
<p style="margin:0 0 24px;font-size:16px;">${escapeHtml(intro)}</p>
<p style="margin:0 0 24px;"><a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:14px 22px;border-radius:10px;background:#1769ff;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;">${escapeHtml(action)}</a></p>
<p style="margin:0 0 12px;font-size:14px;color:#41566e;">${escapeHtml(expiry)}</p>
<p style="margin:0;font-size:14px;color:#41566e;">${escapeHtml(copy.ignore)}</p>
</div>
</div>
</body>
</html>`;

  return {
    subject,
    text,
    html,
    headers: {
      "Auto-Submitted": "auto-generated",
      "Content-Language": meta.htmlLang,
    },
  };
}

function sanitizedEmailErrorCode(error: unknown): string {
  if (!error || typeof error !== "object") return "E_UNKNOWN";
  const code = Reflect.get(error, "code");
  return typeof code === "string" && /^E_[A-Z0-9_]+$/.test(code)
    ? code
    : "E_UNKNOWN";
}

export async function sendAuthEmail({
  binding,
  kind,
  to,
  url,
  locale,
  request,
  releaseSmokeSecret,
  releaseSmokeBuildSha,
}: {
  binding?: SendEmail;
  kind: AuthEmailKind;
  to: string;
  url: string;
  locale: AzylGoLocale;
  request?: Request;
  releaseSmokeSecret?: string;
  releaseSmokeBuildSha?: string;
}): Promise<void> {
  let actionUrl: string;
  try {
    actionUrl = validateAuthEmailActionUrl(url, request);
  } catch (error) {
    const code = error instanceof AuthEmailDeliveryError ? error.code : "E_UNKNOWN";
    console.error("auth.email.delivery_failed", { kind, code });
    throw new AuthEmailDeliveryError(code);
  }

  if (!binding) {
    const code = "E_BINDING_MISSING";
    console.error("auth.email.delivery_failed", { kind, code });
    throw new AuthEmailDeliveryError(code);
  }

  const rendered = renderAuthEmail(kind, locale, actionUrl);
  let releaseSmokeHeaders: Record<string, string>;
  try {
    releaseSmokeHeaders = await releaseSmokeEmailHeaders({
      kind,
      to,
      actionUrl,
      secret: releaseSmokeSecret,
      buildSha: releaseSmokeBuildSha,
    });
  } catch {
    const code = "E_RELEASE_SMOKE_INVALID";
    console.error("auth.email.delivery_failed", { kind, code });
    throw new AuthEmailDeliveryError(code);
  }
  try {
    await binding.send({
      to,
      from: AUTH_EMAIL_FROM,
      ...rendered,
      headers: {
        ...rendered.headers,
        ...releaseSmokeHeaders,
      },
    });
  } catch (error) {
    const code = sanitizedEmailErrorCode(error);
    console.error("auth.email.delivery_failed", { kind, code });
    throw new AuthEmailDeliveryError(code);
  }
}

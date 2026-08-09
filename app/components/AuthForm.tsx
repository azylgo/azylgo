"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import type { AuthR1Messages, AuthR1Mode } from "../content/auth-r1";
import UnverifiedAccountDeletion from "./UnverifiedAccountDeletion";

type AuthRequestContext = "sign-in" | "sign-up" | "verification" | "forgot" | "reset";

class AuthRequestError extends Error {
  readonly code: string | null;
  readonly status: number;

  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.name = "AuthRequestError";
    this.status = status;
    this.code = code;
  }
}

function formatMinutes(template: string, minutes: number) {
  return template.replace("{minutes}", String(minutes));
}

async function safeErrorCode(response: Response): Promise<string | null> {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  const mediaType = contentType.split(";", 1)[0].trim();
  if (mediaType !== "application/json"
    && !(mediaType.startsWith("application/") && mediaType.endsWith("+json"))) return null;

  const declaredLength = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > 8192) return null;

  try {
    const text = await response.clone().text();
    if (text.length > 8192) return null;
    const payload = JSON.parse(text) as { code?: unknown };
    return typeof payload.code === "string" && /^[A-Z][A-Z0-9_]{1,80}$/.test(payload.code)
      ? payload.code
      : null;
  } catch {
    return null;
  }
}

async function localizedError(
  response: Response,
  context: AuthRequestContext,
  c: AuthR1Messages["form"],
) {
  const code = await safeErrorCode(response);

  if (response.status === 429) {
    const retryAfter = Number(
      response.headers.get("retry-after") ??
      response.headers.get("x-retry-after") ??
      "60",
    );
    return {
      code,
      message: formatMinutes(
        c.errors.tooMany,
        Math.max(1, Math.ceil((Number.isFinite(retryAfter) ? retryAfter : 60) / 60)),
      ),
    };
  }

  if (code === "EMAIL_NOT_VERIFIED") {
    return { code, message: c.errors.emailUnverified };
  }
  if (code === "INVALID_TOKEN" || code === "TOKEN_EXPIRED") {
    return { code, message: c.errors.invalidReset };
  }

  if (context === "sign-in" && [400, 401, 422].includes(response.status)) {
    return { code, message: c.errors.credentials };
  }
  if (context === "sign-up" && [400, 409, 422].includes(response.status)) {
    return { code, message: c.errors.registration };
  }
  if (context === "verification") {
    return { code, message: c.errors.verificationUnavailable };
  }
  if (context === "forgot" || context === "reset") {
    return {
      code,
      message: context === "reset" ? c.errors.invalidReset : c.errors.resetUnavailable,
    };
  }
  return {
    code,
    message: context === "sign-up"
      ? c.errors.signUpUnavailable
      : c.errors.signInUnavailable,
  };
}

async function authRequest(
  path: string,
  body: Record<string, unknown>,
  context: AuthRequestContext,
  c: AuthR1Messages["form"],
) {
  const response = await fetch("/api/auth/" + path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });

  if (!response.ok) {
    const safe = await localizedError(response, context, c);
    throw new AuthRequestError(safe.message, response.status, safe.code);
  }
  return response;
}

async function persistAuthenticatedLocale(locale: AzylGoLocale) {
  try {
    const response = await fetch("/rejestracja/locale", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ locale }),
      cache: "no-store",
      keepalive: true,
    });
    if (response.body) await response.body.cancel();
  } catch {
    // Authentication succeeded; the signed query/cookie fallback remains available.
  }
}

function authHref(
  path: string,
  locale: AzylGoLocale,
  returnTo: string,
  extra?: Record<string, string>,
) {
  const params = new URLSearchParams({ lang: locale, returnTo, ...extra });
  return path + "?" + params.toString();
}

function accountPlaceholderName() {
  const id = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
  return "acct_client_" + id;
}

export default function AuthForm({
  mode,
  returnTo = "/konto",
  locale,
  messages,
  resetToken,
  verificationReady = false,
}: {
  mode: AuthR1Mode;
  returnTo?: string;
  locale: AzylGoLocale;
  messages: AuthR1Messages;
  resetToken?: string;
  verificationReady?: boolean;
}) {
  const c = messages.form;
  const isSignUp = mode === "sign-up";
  const isSignIn = mode === "sign-in";
  const isForgot = mode === "forgot-password";
  const isReset = mode === "reset-password";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [verificationPending, setVerificationPending] = useState(false);
  const [resent, setResent] = useState(false);
  const [resetRequested, setResetRequested] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [verificationAttempt, setVerificationAttempt] = useState(0);
  const verificationStarted = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);

  const signInHref = authHref("/logowanie", locale, returnTo);
  const signUpHref = authHref("/rejestracja", locale, returnTo);
  const forgotHref = authHref("/zapomniane-haslo", locale, returnTo);
  const verificationCallback = authHref(
    "/potwierdz-email",
    locale,
    returnTo,
    { verified: "1" },
  );
  const resetDestination = authHref("/reset-hasla", locale, returnTo);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  useEffect(() => {
    if (mode !== "verify-email" || !verificationReady || verificationStarted.current) return;
    verificationStarted.current = true;
    setBusy(true);
    setError("");

    void (async () => {
      try {
        void persistAuthenticatedLocale(locale);
        const response = await fetch("/api/portal/intake", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) throw new Error(c.errors.accountConfigure);
        window.location.replace(returnTo);
      } catch {
        verificationStarted.current = false;
        setError(c.errors.accountConfigure);
        setBusy(false);
      }
    })();
  }, [c.errors.accountConfigure, locale, mode, returnTo, verificationAttempt, verificationReady]);

  function validateEmail() {
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      setError(c.errors.emailRequired);
      return null;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      setError(c.errors.emailInvalid);
      return null;
    }
    return normalized;
  }

  function validateNewPassword() {
    if (!password) {
      setError(c.errors.passwordRequired);
      return false;
    }
    if (password.length < 12) {
      setError(c.errors.shortPassword);
      return false;
    }
    if (password.length > 128) {
      setError(c.errors.longPassword);
      return false;
    }
    if (password !== repeatPassword) {
      setError(c.errors.mismatch);
      return false;
    }
    return true;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setResent(false);

    const normalizedEmail = isReset ? null : validateEmail();
    if (!isReset && !normalizedEmail) return;

    if (isSignIn && !password) {
      setError(c.errors.passwordRequired);
      return;
    }
    if ((isSignUp || isReset) && !validateNewPassword()) return;

    setBusy(true);
    try {
      if (isSignUp) {
        await authRequest("sign-up/email", {
          name: accountPlaceholderName(),
          email: normalizedEmail,
          password,
          callbackURL: verificationCallback,
        }, "sign-up", c);
        setVerificationPending(true);
        setPassword("");
        setRepeatPassword("");
      } else if (isSignIn) {
        await authRequest("sign-in/email", {
          email: normalizedEmail,
          password,
          rememberMe: true,
          callbackURL: returnTo,
        }, "sign-in", c);
        void persistAuthenticatedLocale(locale);
        window.location.replace(returnTo);
        return;
      } else if (isForgot) {
        await authRequest("request-password-reset", {
          email: normalizedEmail,
          redirectTo: resetDestination,
        }, "forgot", c);
        setResetRequested(true);
      } else if (isReset && resetToken) {
        await authRequest("reset-password", {
          newPassword: password,
          token: resetToken,
        }, "reset", c);
        setPassword("");
        setRepeatPassword("");
        setResetDone(true);
      }
    } catch (requestError) {
      if (
        isSignIn &&
        requestError instanceof AuthRequestError &&
        requestError.code === "EMAIL_NOT_VERIFIED"
      ) {
        setVerificationPending(true);
      } else {
        setError(requestError instanceof Error ? requestError.message : c.errors.generic);
      }
    } finally {
      setBusy(false);
    }
  }

  async function resendVerification() {
    if (busy) return;
    const normalizedEmail = validateEmail();
    if (!normalizedEmail) return;

    setBusy(true);
    setError("");
    setResent(false);
    try {
      await authRequest("send-verification-email", {
        email: normalizedEmail,
        callbackURL: verificationCallback,
      }, "verification", c);
      setResent(true);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  if (mode === "verify-email") {
    if (!verificationReady) {
      return (
        <div className="auth-form">
          <h2>{c.invalidLinkTitle}</h2>
          <p>{c.invalidLinkLead}</p>
          <Link className="button button-primary auth-submit" href={signInHref}>
            {c.backToSignIn}<span aria-hidden="true">→</span>
          </Link>
        </div>
      );
    }
    return (
      <div className="auth-form" aria-busy={busy}>
        <h2>{c.verifiedTitle}</h2>
        {error && <p className="auth-error" role="alert" tabIndex={-1} ref={errorRef}>{error}</p>}
        {error && (
          <button
            className="button button-primary auth-submit"
            type="button"
            onClick={() => {
              verificationStarted.current = false;
              setVerificationAttempt((value) => value + 1);
            }}
          >
            {c.retry}<span aria-hidden="true">→</span>
          </button>
        )}
      </div>
    );
  }

  if (isReset && !resetToken) {
    return (
      <div className="auth-form">
        <h2>{c.invalidLinkTitle}</h2>
        <p>{c.invalidLinkLead}</p>
        <Link className="button button-primary auth-submit" href={forgotHref}>
          {c.sendReset}<span aria-hidden="true">→</span>
        </Link>
      </div>
    );
  }

  if (verificationPending) {
    return (
      <div className="auth-form" aria-busy={busy}>
        <h2>{c.verificationSentTitle}</h2>
        <p>{c.verificationSentLead}</p>
        {resent && <p role="status">{c.resent}</p>}
        <a className="button button-secondary auth-submit" href="https://mail.google.com/mail/u/0/#inbox" target="_blank" rel="noreferrer">
          Gmail
          <span aria-hidden="true">&gt;</span>
        </a>

        {error && <p className="auth-error" role="alert" tabIndex={-1} ref={errorRef}>{error}</p>}
        <button className="button button-primary auth-submit" type="button" disabled={busy} onClick={resendVerification}>
          {busy ? c.resending : c.resendVerification}<span aria-hidden="true">→</span>
        </button>
        <p className="auth-switch">
          <button
            className="auth-link-button"
            type="button"
            onClick={() => {
              setVerificationPending(false);
              setEmail("");
              setError("");
            }}
          >{c.changeEmail}</button>
        </p>
        {email.trim() && (
          <UnverifiedAccountDeletion
            locale={locale}
            email={email.trim().toLowerCase()}
            passwordLabel={c.password}
          />
        )}
      </div>
    );
  }

  if (resetRequested) {
    return (
      <div className="auth-form">
        <h2>{c.resetSentTitle}</h2>
        <p>{c.resetSentLead}</p>
        <Link className="button button-primary auth-submit" href={signInHref}>
          {c.backToSignIn}<span aria-hidden="true">→</span>
        </Link>
      </div>
    );
  }

  if (resetDone) {
    return (
      <div className="auth-form">
        <h2>{c.resetDoneTitle}</h2>
        <p>{c.resetDoneLead}</p>
        <Link className="button button-primary auth-submit" href={signInHref}>
          {c.signIn}<span aria-hidden="true">→</span>
        </Link>
      </div>
    );
  }

  return (
    <form className="auth-form" onSubmit={submit} noValidate aria-busy={busy}>
      {!isReset && (
        <label className="auth-field">
          <span>{c.email}</span>
          <input
            required
            type="email"
            maxLength={254}
            autoComplete="email"
            inputMode="email"
            aria-describedby="auth-email-hint"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <small id="auth-email-hint">{c.emailHint}</small>
        </label>
      )}

      {(isSignIn || isSignUp || isReset) && (
        <label className="auth-field">
          <span>{c.password}</span>
          <input
            required
            type="password"
            minLength={isSignUp || isReset ? 12 : undefined}
            maxLength={128}
            autoComplete={isSignIn ? "current-password" : "new-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {(isSignUp || isReset) && <small>{c.passwordHint}</small>}
        </label>
      )}

      {(isSignUp || isReset) && (
        <label className="auth-field">
          <span>{c.repeatPassword}</span>
          <input
            required
            type="password"
            minLength={12}
            maxLength={128}
            autoComplete="new-password"
            value={repeatPassword}
            onChange={(event) => setRepeatPassword(event.target.value)}
          />
        </label>
      )}

      {isSignIn && (
        <p className="auth-switch"><Link href={forgotHref}>{c.forgotPassword}</Link></p>
      )}

      {error && <p className="auth-error" role="alert" tabIndex={-1} ref={errorRef}>{error}</p>}
      <button className="button button-primary auth-submit" type="submit" disabled={busy}>
        {busy
          ? c.wait
          : isSignUp
            ? c.create
            : isSignIn
              ? c.signIn
              : isForgot
                ? c.sendReset
                : c.resetAction}
        <span aria-hidden="true">→</span>
      </button>

      {(isSignUp || isSignIn) && (
        <p className="auth-switch">
          {isSignUp ? c.already : c.newAccount}{" "}
          <Link href={isSignUp ? signInHref : signUpHref}>
            {isSignUp ? c.signIn : c.register}
          </Link>
        </p>
      )}
      {isForgot && (
        <p className="auth-switch"><Link href={signInHref}>{c.backToSignIn}</Link></p>
      )}
    </form>
  );
}

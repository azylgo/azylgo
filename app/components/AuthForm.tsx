"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import type { AuthR1Messages, AuthR1Mode } from "../content/auth-r1";
import UnverifiedAccountDeletion from "./UnverifiedAccountDeletion";

type AuthRequestContext = "sign-in" | "sign-up" | "social" | "verification" | "forgot" | "reset";

export type AuthSocialProvider = "google" | "apple";
export type AuthSocialProviderAvailability = Record<AuthSocialProvider, boolean>;

const NO_SOCIAL_PROVIDERS: AuthSocialProviderAvailability = {
  google: false,
  apple: false,
};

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
  if (context === "social") {
    return { code, message: c.errors.socialUnavailable };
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

function socialRedirectUrl(provider: AuthSocialProvider, value: unknown) {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const url = new URL(value);
    const expectedHost = provider === "google" ? "accounts.google.com" : "appleid.apple.com";
    return url.protocol === "https:" && url.hostname === expectedHost ? url : null;
  } catch {
    return null;
  }
}

function SocialProviderIcon({ provider }: { provider: AuthSocialProvider }) {
  if (provider === "google") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#4285F4" d="M21.6 12.23c0-.72-.06-1.25-.2-1.8H12v3.42h5.52a4.72 4.72 0 0 1-2.05 3.09l-.02.11 2.98 2.31.21.02c1.94-1.79 2.96-4.42 2.96-7.15Z" />
        <path fill="#34A853" d="M12 22c2.7 0 4.97-.89 6.63-2.62l-3.16-2.44c-.85.58-2 1-3.47 1a6 6 0 0 1-5.67-4.14l-.1.01-3.1 2.4-.04.1A10 10 0 0 0 12 22Z" />
        <path fill="#FBBC05" d="M6.33 13.8A6.2 6.2 0 0 1 6 12c0-.63.11-1.23.32-1.8v-.12L3.18 7.64l-.1.05A10 10 0 0 0 2 12c0 1.55.36 3.02 1.08 4.31l3.25-2.51Z" />
        <path fill="#EA4335" d="M12 6.06c1.88 0 3.14.81 3.87 1.48l2.83-2.76A9.57 9.57 0 0 0 12 2a10 10 0 0 0-8.91 5.69l3.23 2.51A6.02 6.02 0 0 1 12 6.06Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M17.05 12.54c.02 2.37 2.08 3.16 2.1 3.17-.02.06-.33 1.13-1.08 2.23-.65.95-1.32 1.9-2.38 1.92-1.03.02-1.37-.61-2.55-.61-1.19 0-1.56.59-2.54.63-1.02.04-1.8-1.03-2.45-1.97-1.33-1.92-2.35-5.43-.98-7.8a3.8 3.8 0 0 1 3.23-1.96c1-.02 1.94.67 2.55.67.61 0 1.76-.83 2.96-.71.5.02 1.92.2 2.83 1.53-.07.04-1.69.98-1.69 2.9Zm-1.93-5.7c.54-.66.91-1.58.81-2.5-.79.03-1.75.53-2.31 1.18-.5.58-.95 1.52-.83 2.42.88.07 1.78-.45 2.33-1.1Z" />
    </svg>
  );
}

function PasswordField({
  id,
  name,
  label,
  hint,
  value,
  visible,
  busy,
  autoComplete,
  minLength,
  showLabel,
  hideLabel,
  onChange,
  onToggle,
}: {
  id: string;
  name: string;
  label: string;
  hint?: string;
  value: string;
  visible: boolean;
  busy: boolean;
  autoComplete: "current-password" | "new-password";
  minLength?: number;
  showLabel: string;
  hideLabel: string;
  onChange: (value: string) => void;
  onToggle: () => void;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <div className="auth-password-control">
        <input
          id={id}
          name={name}
          required
          type={visible ? "text" : "password"}
          minLength={minLength}
          maxLength={128}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          inputMode="text"
          aria-describedby={hintId}
          value={value}
          disabled={busy}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          className="auth-password-toggle"
          type="button"
          aria-controls={id}
          aria-pressed={visible}
          title={visible ? hideLabel : showLabel}
          disabled={busy}
          onClick={onToggle}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {visible ? (
              <>
                <path d="M3 3l18 18" />
                <path d="M10.6 10.7a2 2 0 0 0 2.7 2.7" />
                <path d="M9.9 4.2A10.8 10.8 0 0 1 12 4c5.3 0 8.7 4.8 9.5 6.1a3.4 3.4 0 0 1 0 3.8 15.4 15.4 0 0 1-2.2 2.8M6.1 6.1A15.5 15.5 0 0 0 2.5 10a3.4 3.4 0 0 0 0 3.8C3.3 15.2 6.7 20 12 20c1.4 0 2.7-.3 3.8-.8" />
              </>
            ) : (
              <>
                <path d="M2.5 10.1a3.4 3.4 0 0 0 0 3.8C3.3 15.2 6.7 20 12 20s8.7-4.8 9.5-6.1a3.4 3.4 0 0 0 0-3.8C20.7 8.8 17.3 4 12 4S3.3 8.8 2.5 10.1Z" />
                <circle cx="12" cy="12" r="3" />
              </>
            )}
          </svg>
          <span className="sr-only">{visible ? hideLabel : showLabel}</span>
        </button>
      </div>
      {hint && <small id={hintId}>{hint}</small>}
    </div>
  );
}

export default function AuthForm({
  mode,
  returnTo = "/konto",
  locale,
  messages,
  resetToken,
  socialProviders = NO_SOCIAL_PROVIDERS,
  initialSocialError = false,
}: {
  mode: AuthR1Mode;
  returnTo?: string;
  locale: AzylGoLocale;
  messages: AuthR1Messages;
  resetToken?: string;
  socialProviders?: AuthSocialProviderAvailability;
  initialSocialError?: boolean;
}) {
  const router = useRouter();
  const c = messages.form;
  const isSignUp = mode === "sign-up";
  const isSignIn = mode === "sign-in";
  const isForgot = mode === "forgot-password";
  const isReset = mode === "reset-password";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [repeatPasswordVisible, setRepeatPasswordVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialSocialError ? c.errors.socialUnavailable : "");
  const [verificationPending, setVerificationPending] = useState(false);
  const [resent, setResent] = useState(false);
  const [resetRequested, setResetRequested] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const hasSocialProviders = socialProviders.google || socialProviders.apple;

  const signInHref = authHref("/logowanie", locale, returnTo);
  const signUpHref = authHref("/rejestracja", locale, returnTo);
  const forgotHref = authHref("/zapomniane-haslo", locale, returnTo);
  const verificationCallback = authHref(
    "/potwierdz-email",
    locale,
    "/onboarding",
    { verified: "1" },
  );
  const resetDestination = authHref("/reset-hasla", locale, returnTo);
  const socialErrorCallback = authHref(
    isSignUp ? "/rejestracja" : "/logowanie",
    locale,
    returnTo,
    { oauthError: "1" },
  );

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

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

  async function startSocialSignIn(provider: AuthSocialProvider) {
    if (busy || !socialProviders[provider]) return;

    setBusy(true);
    setError("");
    try {
      const response = await authRequest("sign-in/social", {
        provider,
        callbackURL: isSignUp ? "/onboarding" : returnTo,
        newUserCallbackURL: "/onboarding",
        errorCallbackURL: socialErrorCallback,
        disableRedirect: true,
        ...(isSignUp ? { requestSignUp: true } : {}),
      }, "social", c);

      const declaredLength = Number(response.headers.get("content-length") ?? "0");
      if (Number.isFinite(declaredLength) && declaredLength > 8192) {
        throw new Error(c.errors.socialUnavailable);
      }
      const responseText = await response.text();
      if (responseText.length > 8192) throw new Error(c.errors.socialUnavailable);
      const payload = JSON.parse(responseText) as { url?: unknown };
      const destination = socialRedirectUrl(provider, payload.url);
      if (!destination) throw new Error(c.errors.socialUnavailable);

      void persistAuthenticatedLocale(locale);
      window.location.assign(destination.href);
    } catch (requestError) {
      setError(requestError instanceof AuthRequestError
        ? requestError.message
        : c.errors.socialUnavailable);
      setBusy(false);
    }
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
        router.replace(returnTo);
        router.refresh();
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
      <div className="auth-form auth-verification-pending" aria-busy={busy}>
        <div className="auth-verification-heading">
          <span className="auth-verification-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M3.5 6.5h17v12h-17z"/><path d="m4.5 7.5 7.5 6 7.5-6"/></svg>
          </span>
          <div>
            <h2>{c.verificationSentTitle}</h2>
            <p>{c.verificationSentLead}</p>
          </div>
        </div>
        {email.trim() && <p className="auth-verification-address"><bdi>{email.trim()}</bdi></p>}
        <p className="auth-verification-tip">{c.verificationInboxTip}</p>
        {resent && <p className="auth-status" role="status">{c.resent}</p>}
        {error && <p className="auth-error" role="alert" tabIndex={-1} ref={errorRef}>{error}</p>}
        <button className="button button-secondary auth-submit" type="button" disabled={busy} onClick={resendVerification}>
          {busy ? c.resending : c.resendVerification}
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
            showPasswordLabel={c.showPassword}
            hidePasswordLabel={c.hidePassword}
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
      {(isSignUp || isSignIn) && hasSocialProviders && (
        <>
          <div className="auth-social-options">
            {socialProviders.google && (
              <button className="button button-secondary auth-social-button" type="button" disabled={busy} onClick={() => void startSocialSignIn("google")}>
                <SocialProviderIcon provider="google" />
                <span>{c.continueWithGoogle}</span>
              </button>
            )}
            {socialProviders.apple && (
              <button className="button button-secondary auth-social-button" type="button" disabled={busy} onClick={() => void startSocialSignIn("apple")}>
                <SocialProviderIcon provider="apple" />
                <span>{c.continueWithApple}</span>
              </button>
            )}
          </div>
          <p className="auth-separator"><span>{c.orUseEmail}</span></p>
        </>
      )}

      {!isReset && (
        <div className="auth-field">
          <label htmlFor="auth-email">{c.email}</label>
          <input
            id="auth-email"
            name="email"
            required
            type="email"
            maxLength={254}
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="email"
            aria-describedby="auth-email-hint"
            value={email}
            disabled={busy}
            onChange={(event) => setEmail(event.target.value)}
          />
          <small id="auth-email-hint">{c.emailHint}</small>
        </div>
      )}

      {(isSignIn || isSignUp || isReset) && (
        <PasswordField
          id="auth-password"
          name="password"
          label={c.password}
          hint={isSignUp || isReset ? c.passwordHint : undefined}
          value={password}
          visible={passwordVisible}
          busy={busy}
          autoComplete={isSignIn ? "current-password" : "new-password"}
          minLength={isSignUp || isReset ? 12 : undefined}
          showLabel={c.showPassword}
          hideLabel={c.hidePassword}
          onChange={setPassword}
          onToggle={() => setPasswordVisible((visible) => !visible)}
        />
      )}

      {(isSignUp || isReset) && (
        <PasswordField
          id="auth-repeat-password"
          name="password-confirmation"
          label={c.repeatPassword}
          value={repeatPassword}
          visible={repeatPasswordVisible}
          busy={busy}
          autoComplete="new-password"
          minLength={12}
          showLabel={c.showPassword}
          hideLabel={c.hidePassword}
          onChange={setRepeatPassword}
          onToggle={() => setRepeatPasswordVisible((visible) => !visible)}
        />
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

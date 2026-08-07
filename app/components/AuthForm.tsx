"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { AuthMessages } from "../content/auth-locales";
import { formatMessage } from "../content";
import type { V118Locale } from "../../lib/v118-locale";

type Mode = "sign-in" | "sign-up";
type SelfServiceRole = "applicant" | "helper" | "lawyer";
type RegistrationPath = "own-case" | "helping";
type HelpingKind = "lawyer" | "representative" | "helper";

type AuthRequestContext = "sign-in" | "sign-up";

type AuthErrorPayload = {
  code?: string;
  message?: string;
};

async function safeError(
  response: Response,
  context: AuthRequestContext,
  c: AuthMessages["form"],
) {
  let payload: AuthErrorPayload = {};
  try {
    payload = await response.clone().json() as AuthErrorPayload;
  } catch {
    // The status code still gives us a safe, localized fallback.
  }

  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("retry-after") || response.headers.get("x-retry-after") || 60);
    return formatMessage(c.errors.tooMany, { minutes: Math.max(1, Math.ceil(retryAfter / 60)) });
  }
  if (context === "sign-up" && payload.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") {
    return c.errors.accountMayExist;
  }
  if (response.status === 401 || response.status === 400 || response.status === 422) {
    if (context === "sign-up") return c.errors.registration;
    return c.errors.credentials;
  }
  return context === "sign-up" ? c.errors.signUpUnavailable : c.errors.signInUnavailable;
}

async function authRequest(
  path: string,
  body: Record<string, unknown>,
  context: AuthRequestContext,
  c: AuthMessages["form"],
) {
  const response = await fetch(`/api/auth/${path}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(await safeError(response, context, c));
  return response;
}

export default function AuthForm({
  mode,
  returnTo = "/konto",
  initialRole = "applicant",
  fixedRole,
  locale,
  messages,
}: {
  mode: Mode;
  returnTo?: string;
  initialRole?: SelfServiceRole;
  fixedRole?: SelfServiceRole;
  locale: V118Locale;
  messages: AuthMessages;
}) {
  const c = messages.form;
  const pathOptions = c.paths as ReadonlyArray<{ value: RegistrationPath; title: string; description: string }>;
  const helpingOptions = c.helpingKinds as ReadonlyArray<{ value: HelpingKind; title: string; description: string }>;
  const isSignUp = mode === "sign-up";
  const effectiveInitialRole = fixedRole ?? initialRole;
  const [givenNames, setGivenNames] = useState("");
  const [familyNames, setFamilyNames] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [registrationPath, setRegistrationPath] = useState<RegistrationPath>(effectiveInitialRole === "applicant" ? "own-case" : "helping");
  const [helpingKind, setHelpingKind] = useState<HelpingKind>(effectiveInitialRole === "lawyer" ? "lawyer" : "representative");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  const switchHref = isSignUp
    ? `/logowanie?returnTo=${encodeURIComponent(returnTo)}&lang=${locale}`
    : `/rejestracja?returnTo=${encodeURIComponent(returnTo)}&lang=${locale}`;

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  async function saveAccountConfiguration(payload: Record<string, unknown>) {
    const response = await fetch("/api/portal/onboarding", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
    if (response.status === 401) throw new Error(c.errors.accountMayExist);
    if (!response.ok) throw new Error(c.errors.roleSave);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError(c.errors.emailRequired);
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError(c.errors.emailInvalid);
      return;
    }
    if (!password) {
      setError(c.errors.passwordRequired);
      return;
    }
    if (isSignUp && password !== confirmPassword) {
      setError(c.errors.mismatch);
      return;
    }
    if (isSignUp && (!givenNames.trim() || !familyNames.trim())) {
      setError(c.errors.namesRequired);
      return;
    }
    if (isSignUp && password.length < 12) {
      setError(c.errors.shortPassword);
      return;
    }

    setBusy(true);
    try {
      if (isSignUp) {
        await authRequest("sign-up/email", {
          name: `${givenNames.trim()} ${familyNames.trim()}`,
          email: normalizedEmail,
          password,
          callbackURL: returnTo,
        }, "sign-up", c);
        const role: SelfServiceRole = fixedRole ?? (registrationPath === "own-case"
          ? "applicant"
          : helpingKind === "lawyer" ? "lawyer" : "helper");
        await saveAccountConfiguration({
          action: "configure_account",
          role,
          helperKind: registrationPath === "helping" ? helpingKind : "not_applicable",
          locale,
        });
      } else {
        await authRequest("sign-in/email", {
          email: normalizedEmail,
          password,
          rememberMe: true,
          callbackURL: returnTo,
        }, "sign-in", c);
        await saveAccountConfiguration({ action: "set_locale", locale });
      }

      window.location.replace(returnTo);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={submit} noValidate aria-busy={busy}>
      {isSignUp && (
        <>
          <div className="auth-name-grid">
            <label className="auth-field">
              <span>{c.givenNames}</span>
              <input required maxLength={100} autoComplete="given-name" value={givenNames} onChange={(event) => setGivenNames(event.target.value)} />
              <small>{c.givenNamesHint}</small>
            </label>
            <label className="auth-field">
              <span>{c.familyNames}</span>
              <input required maxLength={100} autoComplete="family-name" value={familyNames} onChange={(event) => setFamilyNames(event.target.value)} />
              <small>{c.familyNamesHint}</small>
            </label>
          </div>
          {!fixedRole && (
            <>
              <fieldset className="auth-roles">
                <legend>{c.useQuestion}</legend>
                {pathOptions.map((option) => (
                  <label key={option.value} className={registrationPath === option.value ? "selected" : ""}>
                    <input type="radio" name="registration-path" value={option.value} checked={registrationPath === option.value} onChange={() => setRegistrationPath(option.value)} />
                    <span><strong>{option.title}</strong><small>{option.description}</small></span>
                  </label>
                ))}
              </fieldset>
              {registrationPath === "helping" && (
                <fieldset className="auth-roles auth-subroles">
                  <legend>{c.helpingQuestion}</legend>
                  {helpingOptions.map((option) => (
                    <label key={option.value} className={helpingKind === option.value ? "selected" : ""}>
                      <input type="radio" name="helping-kind" value={option.value} checked={helpingKind === option.value} onChange={() => setHelpingKind(option.value)} />
                      <span><strong>{option.title}</strong><small>{option.description}</small></span>
                    </label>
                  ))}
                  <p className="auth-role-note">{c.accessNote}</p>
                </fieldset>
              )}
            </>
          )}
        </>
      )}

      <label className="auth-field">
        <span>{c.email}</span>
        <input required type="email" maxLength={254} autoComplete="email" inputMode="email" aria-describedby="auth-email-hint" value={email} onChange={(event) => setEmail(event.target.value)} />
        {!isSignUp && <small id="auth-email-hint">{c.emailHint}</small>}
      </label>
      <label className="auth-field">
        <span>{c.password}</span>
        <input required type="password" minLength={isSignUp ? 12 : undefined} maxLength={128} autoComplete={isSignUp ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} />
        {isSignUp && <small>{c.passwordHint}</small>}
      </label>
      {isSignUp && (
        <label className="auth-field">
          <span>{c.repeatPassword}</span>
          <input required type="password" minLength={12} maxLength={128} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
        </label>
      )}

      {error && <p className="auth-error" role="alert" tabIndex={-1} ref={errorRef}>{error}</p>}
      <button className="button button-primary auth-submit" type="submit" disabled={busy}>
        {busy ? c.wait : isSignUp ? c.create : c.signIn}<span aria-hidden="true">→</span>
      </button>

      <p className="auth-switch">
        {isSignUp ? c.already : c.newAccount}{" "}
        <Link href={switchHref}>{isSignUp ? c.signIn : c.register}</Link>
      </p>
    </form>
  );
}

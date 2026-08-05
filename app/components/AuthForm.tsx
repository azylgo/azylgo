"use client";

import { useState } from "react";
import Link from "next/link";
import { formatMessage, getMessages } from "../content";

type Mode = "sign-in" | "sign-up";
type SelfServiceRole = "applicant" | "helper" | "lawyer";
type RegistrationPath = "own-case" | "helping";
type HelpingKind = "lawyer" | "representative" | "helper";

const c = getMessages("pl").auth.form;
const pathOptions = c.paths as ReadonlyArray<{ value: RegistrationPath; title: string; description: string }>;
const helpingOptions = c.helpingKinds as ReadonlyArray<{ value: HelpingKind; title: string; description: string }>;

function safeError(response: Response, payload: unknown) {
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("x-retry-after") || 60);
    return formatMessage(c.errors.tooMany, { minutes: Math.max(1, Math.ceil(retryAfter / 60)) });
  }
  if (response.status === 401 || response.status === 400 || response.status === 422) {
    return c.errors.credentials;
  }
  if (typeof payload === "object" && payload !== null && "message" in payload) {
    const message = String((payload as { message: unknown }).message);
    if (message.length > 0 && message.length < 180) return message;
  }
  return c.errors.unavailable;
}

async function authRequest(path: string, body: Record<string, unknown>) {
  const response = await fetch(`/api/auth/${path}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // A generic error below is safer than exposing an invalid upstream body.
  }
  if (!response.ok) throw new Error(safeError(response, payload));
  return payload;
}

export default function AuthForm({
  mode,
  returnTo = "/konto",
  initialRole = "applicant",
}: {
  mode: Mode;
  returnTo?: string;
  initialRole?: SelfServiceRole;
}) {
  const isSignUp = mode === "sign-up";
  const [givenNames, setGivenNames] = useState("");
  const [familyNames, setFamilyNames] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [registrationPath, setRegistrationPath] = useState<RegistrationPath>(initialRole === "applicant" ? "own-case" : "helping");
  const [helpingKind, setHelpingKind] = useState<HelpingKind>(initialRole === "lawyer" ? "lawyer" : "representative");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");

    if (isSignUp && password !== confirmPassword) {
      setError(c.errors.mismatch);
      return;
    }
    if (isSignUp && (!givenNames.trim() || !familyNames.trim())) {
      setError(c.errors.namesRequired);
      return;
    }
    if (password.length < 12) {
      setError(c.errors.shortPassword);
      return;
    }

    setBusy(true);
    try {
      if (isSignUp) {
        await authRequest("sign-up/email", {
          name: `${givenNames.trim()} ${familyNames.trim()}`,
          email: email.trim().toLowerCase(),
          password,
          callbackURL: "/konto",
        });
      }

      await authRequest("sign-in/email", {
        email: email.trim().toLowerCase(),
        password,
        rememberMe: true,
        callbackURL: returnTo,
      });

      if (isSignUp) {
        const role: SelfServiceRole = registrationPath === "own-case"
          ? "applicant"
          : helpingKind === "lawyer" ? "lawyer" : "helper";
        const onboarding = await fetch("/api/portal/onboarding", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ role }),
        });
        if (!onboarding.ok) throw new Error(c.errors.roleSave);
      }

      window.location.assign(returnTo);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={submit} noValidate>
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

      <label className="auth-field">
        <span>{c.email}</span>
        <input required type="email" maxLength={254} autoComplete="email" inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <label className="auth-field">
        <span>{c.password}</span>
        <input required type="password" minLength={12} maxLength={128} autoComplete={isSignUp ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} />
        {isSignUp && <small>{c.passwordHint}</small>}
      </label>
      {isSignUp && (
        <label className="auth-field">
          <span>{c.repeatPassword}</span>
          <input required type="password" minLength={12} maxLength={128} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
        </label>
      )}

      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="button button-primary auth-submit" type="submit" disabled={busy}>
        {busy ? c.wait : isSignUp ? c.create : c.signIn}<span aria-hidden="true">→</span>
      </button>

      <p className="auth-switch">
        {isSignUp ? c.already : c.newAccount}{" "}
        <Link href={isSignUp ? "/logowanie" : "/rejestracja"}>{isSignUp ? c.signIn : c.register}</Link>
      </p>
    </form>
  );
}

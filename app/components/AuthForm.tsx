"use client";

import { useState } from "react";
import Link from "next/link";

type Mode = "sign-in" | "sign-up";
type SelfServiceRole = "applicant" | "helper" | "volunteer" | "lawyer";

const roleOptions: Array<{ value: SelfServiceRole; title: string; description: string }> = [
  { value: "applicant", title: "Prowadzę swoją sprawę", description: "Chcę utworzyć własny profil i przejść przez procedurę krok po kroku." },
  { value: "helper", title: "Pomagam bliskiej osobie", description: "Jestem krewnym, znajomym albo inną osobą wspierającą." },
  { value: "volunteer", title: "Pomagam jako wolontariusz", description: "Pracuję samodzielnie lub z organizacją i obsługuję powierzone profile." },
  { value: "lawyer", title: "Jestem prawnikiem", description: "Potrzebuję uporządkowanych spraw, dokumentów, terminów i upoważnień." },
];

function safeError(response: Response, payload: unknown) {
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("x-retry-after") || 60);
    return `Za dużo prób. Spróbuj ponownie za około ${Math.max(1, Math.ceil(retryAfter / 60))} min.`;
  }
  if (response.status === 401 || response.status === 400 || response.status === 422) {
    return "Nie udało się zalogować. Sprawdź adres e-mail i hasło.";
  }
  if (typeof payload === "object" && payload !== null && "message" in payload) {
    const message = String((payload as { message: unknown }).message);
    if (message.length > 0 && message.length < 180) return message;
  }
  return "Usługa jest chwilowo niedostępna. Spróbuj ponownie później.";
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

export default function AuthForm({ mode, returnTo = "/konto" }: { mode: Mode; returnTo?: string }) {
  const isSignUp = mode === "sign-up";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [role, setRole] = useState<SelfServiceRole>("applicant");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");

    if (isSignUp && password !== confirmPassword) {
      setError("Hasła nie są takie same.");
      return;
    }
    if (password.length < 12) {
      setError("Hasło musi mieć co najmniej 12 znaków.");
      return;
    }

    setBusy(true);
    try {
      if (isSignUp) {
        await authRequest("sign-up/email", {
          name: name.trim(),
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
        const onboarding = await fetch("/api/portal/onboarding", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ role }),
        });
        if (!onboarding.ok) throw new Error("Konto powstało, ale nie udało się zapisać wybranej roli. Spróbuj ponownie.");
      }

      window.location.assign(returnTo);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Nie udało się wykonać operacji.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={submit} noValidate>
      {isSignUp && (
        <>
          <label className="auth-field">
            <span>Imię i nazwisko</span>
            <input required minLength={2} maxLength={100} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <fieldset className="auth-roles">
            <legend>Jak chcesz korzystać z AzylGo?</legend>
            {roleOptions.map((option) => (
              <label key={option.value} className={role === option.value ? "selected" : ""}>
                <input type="radio" name="role" value={option.value} checked={role === option.value} onChange={() => setRole(option.value)} />
                <span><strong>{option.title}</strong><small>{option.description}</small></span>
              </label>
            ))}
          </fieldset>
        </>
      )}

      <label className="auth-field">
        <span>Adres e-mail</span>
        <input required type="email" maxLength={254} autoComplete="email" inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <label className="auth-field">
        <span>Hasło</span>
        <input required type="password" minLength={12} maxLength={128} autoComplete={isSignUp ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} />
        {isSignUp && <small>Minimum 12 znaków. Użyj unikalnego hasła, którego nie stosujesz w innych serwisach.</small>}
      </label>
      {isSignUp && (
        <label className="auth-field">
          <span>Powtórz hasło</span>
          <input required type="password" minLength={12} maxLength={128} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
        </label>
      )}

      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="button button-primary auth-submit" type="submit" disabled={busy}>
        {busy ? "Proszę czekać…" : isSignUp ? "Utwórz konto" : "Zaloguj się"}<span aria-hidden="true">→</span>
      </button>

      <p className="auth-switch">
        {isSignUp ? "Masz już konto?" : "Nie masz jeszcze konta?"}{" "}
        <Link href={isSignUp ? "/logowanie" : "/rejestracja"}>{isSignUp ? "Zaloguj się" : "Zarejestruj się"}</Link>
      </p>
    </form>
  );
}

"use client";

import { useState } from "react";
import { getLegacyWorkspaceMessages } from "../content";

const c = getLegacyWorkspaceMessages().account;

export default function SignOutButton() {
  const [busy, setBusy] = useState(false);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin" });
    } finally {
      window.location.assign("/");
    }
  }

  return <button type="button" className="account-signout" onClick={signOut} disabled={busy}>{busy ? c.signingOut : c.signOut}</button>;
}


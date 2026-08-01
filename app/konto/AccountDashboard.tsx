"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { getMessages } from "../content";
import type { PortalDashboard } from "../../db/portal";

const messages = getMessages("pl");
const c = messages.account;

type ActionPayload = Record<string, string>;

const stageLabels: Record<string, string> = {
  application: "Składanie wniosku",
  pending: "Sprawa w toku",
  centre: "Otwarty ośrodek",
  detention: "Detencja",
  refusal: "Negatywna decyzja",
  appeal: "Po odwołaniu",
  closed: "Sprawa zamknięta",
  unknown: "Nie wiem",
};

const accessRoleLabels: Record<string, string> = {
  creator: c.createdByYou,
  owner: c.ownerAccess,
  helper: c.helperAccess,
  representative: c.representativeAccess,
};

export default function AccountDashboard({ initialDashboard }: { initialDashboard: PortalDashboard }) {
  const [dashboard, setDashboard] = useState(initialDashboard);
  const [selectedId, setSelectedId] = useState(initialDashboard.profiles[0]?.id ?? "");
  const [showNewProfile, setShowNewProfile] = useState(initialDashboard.profiles.length === 0);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [copyState, setCopyState] = useState(false);
  const [profileForm, setProfileForm] = useState({ fullName: "", birthDate: "", nationality: "", identifierKind: "TZTC", identifierValue: "", procedureStage: "unknown" });
  const [emailForm, setEmailForm] = useState({ email: "", role: "helper" });
  const [accountCode, setAccountCode] = useState("");
  const selected = useMemo(() => dashboard.profiles.find((profile) => profile.id === selectedId) ?? dashboard.profiles[0], [dashboard.profiles, selectedId]);

  async function send(action: string, payload: ActionPayload = {}) {
    setBusy(action);
    setError("");
    try {
      const response = await fetch("/api/portal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await response.json() as PortalDashboard & { error?: string };
      if (!response.ok) throw new Error(data.error || c.generalError);
      setDashboard(data);
      return data;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.generalError);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function createProfile(event: React.FormEvent) {
    event.preventDefault();
    const previousIds = new Set(dashboard.profiles.map((profile) => profile.id));
    const updated = await send("create_profile", profileForm);
    if (updated) {
      const created = updated.profiles.find((profile) => !previousIds.has(profile.id));
      if (created) setSelectedId(created.id);
      setProfileForm({ fullName: "", birthDate: "", nationality: "", identifierKind: "TZTC", identifierValue: "", procedureStage: "unknown" });
      setShowNewProfile(false);
    }
  }

  async function addEmail(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    if (await send("add_email", { profileId: selected.id, ...emailForm })) setEmailForm({ email: "", role: "helper" });
  }

  async function addCode(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    if (await send("add_code", { profileId: selected.id, accountCode })) setAccountCode("");
  }

  async function revoke(profileId: string, accessId: string, accessType: "email" | "code") {
    if (!window.confirm(c.revokeQuestion)) return;
    await send("revoke_access", { profileId, accessId, accessType });
  }

  async function rotateCode() {
    if (!window.confirm(c.rotateWarning)) return;
    await send("rotate_code");
  }

  async function uploadAuthorization(event: React.FormEvent<HTMLFormElement>, grantId: string) {
    event.preventDefault();
    setBusy(`upload-${grantId}`);
    setError("");
    try {
      const formData = new FormData(event.currentTarget);
      formData.set("grantId", grantId);
      const response = await fetch("/api/portal/authorization", { method: "POST", body: formData });
      const data = await response.json() as PortalDashboard & { error?: string };
      if (!response.ok) throw new Error(data.error || c.generalError);
      setDashboard(data);
      event.currentTarget.reset();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.generalError);
    } finally {
      setBusy("");
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(dashboard.representative.accountCode);
      setCopyState(true);
      window.setTimeout(() => setCopyState(false), 1600);
    } catch {
      setError("Nie udało się skopiować kodu. Zaznacz go i skopiuj ręcznie.");
    }
  }

  return (
    <div className="account-shell">
      <aside className="account-sidebar">
        <Link className="navigator-home-link" href="/"><span aria-hidden="true">←</span> Strona główna</Link>
        <div className="account-identity"><span>ZALOGOWANE KONTO</span><strong>{dashboard.account.displayName}</strong><small>{dashboard.account.email}</small></div>
        <div className="account-code-card"><span>{c.accountCodeTitle}</span><code>{dashboard.representative.accountCode}</code><p>{c.accountCodeText}</p><div><button type="button" onClick={copyCode}>{copyState ? c.copiedCode : c.copyCode}</button><button type="button" onClick={rotateCode}>{c.rotateCode}</button></div></div>
      </aside>

      <section className="account-main">
        <div className="account-heading"><p className="navigator-eyebrow">{c.dashboardEyebrow}</p><h1>{c.dashboardTitle}</h1><p>{c.dashboardLead}</p><div className="navigator-privacy"><span>✓</span><div><strong>Prywatny magazyn danych</strong><p>{c.privacy}</p></div></div></div>

        <div className="account-toolbar"><h2>{c.profilesTitle}</h2><button type="button" className="case-primary" onClick={() => setShowNewProfile((current) => !current)}>{c.newProfile}<span>+</span></button></div>

        {showNewProfile && <form className="account-form-panel" onSubmit={createProfile}><h2>{c.newProfile}</h2><p>{c.newProfileLead}</p><div className="case-form-grid two"><label className="case-field"><span>{c.fullName} *</span><input required autoComplete="name" maxLength={140} value={profileForm.fullName} onChange={(event) => setProfileForm({ ...profileForm, fullName: event.target.value })} /></label><label className="case-field"><span>{c.birthDate} *</span><input required type="date" min="1900-01-01" value={profileForm.birthDate} onChange={(event) => setProfileForm({ ...profileForm, birthDate: event.target.value })} /></label><label className="case-field"><span>{c.nationality} *</span><input required maxLength={80} value={profileForm.nationality} onChange={(event) => setProfileForm({ ...profileForm, nationality: event.target.value })} /></label><label className="case-field"><span>{c.identifierKind} *</span><select value={profileForm.identifierKind} onChange={(event) => setProfileForm({ ...profileForm, identifierKind: event.target.value })}><option value="TZTC">TZTC</option><option value="DPU">Numer DPU</option><option value="SYSTEM">Numer systemowy</option><option value="OTHER">Inny</option></select></label><label className="case-field"><span>{c.identifierValue} *</span><input required maxLength={80} value={profileForm.identifierValue} onChange={(event) => setProfileForm({ ...profileForm, identifierValue: event.target.value })} /></label><label className="case-field"><span>{c.procedureStage} *</span><select value={profileForm.procedureStage} onChange={(event) => setProfileForm({ ...profileForm, procedureStage: event.target.value })}>{Object.entries(stageLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label></div><button type="submit" className="case-primary" disabled={Boolean(busy)}>{busy === "create_profile" ? c.loading : c.createProfile}<span>→</span></button></form>}

        {error && <p className="case-error account-error">{error}</p>}

        {!dashboard.profiles.length ? <div className="account-empty"><p>{c.noProfiles}</p></div> : <div className="account-grid"><div className="profile-list" role="list">{dashboard.profiles.map((profile) => <button type="button" key={profile.id} className={selected?.id === profile.id ? "selected" : ""} onClick={() => setSelectedId(profile.id)}><span><strong>{profile.fullName}</strong><small>{profile.birthDate} · {profile.identifierKind}: {profile.identifierValue}</small></span><em>{accessRoleLabels[profile.accessRole]}</em></button>)}</div>
          {selected && <article className="profile-detail"><div className="profile-person-header"><span>{accessRoleLabels[selected.accessRole]}</span><h2>{selected.fullName}</h2><p>{selected.birthDate} · {selected.nationality}</p><strong>{selected.identifierKind}: {selected.identifierValue}</strong><small>{stageLabels[selected.procedureStage]}</small></div>
            {(selected.accessRole === "creator" || selected.accessRole === "owner") ? <><div className="access-panels"><form onSubmit={addEmail}><h3>{c.addEmailTitle}</h3><p>{c.addEmailText}</p><label className="case-field"><span>{c.email}</span><input required type="email" autoComplete="email" maxLength={254} value={emailForm.email} onChange={(event) => setEmailForm({ ...emailForm, email: event.target.value })} /></label><label className="case-field"><span>{c.emailRole}</span><select value={emailForm.role} onChange={(event) => setEmailForm({ ...emailForm, role: event.target.value })}><option value="helper">{c.helperRole}</option><option value="owner">{c.ownerRole}</option></select></label><button className="case-secondary" type="submit" disabled={Boolean(busy)}>{c.addEmail}</button></form><form onSubmit={addCode}><h3>{c.addCodeTitle}</h3><p>{c.addCodeText}</p><label className="case-field"><span>{c.accountCode}</span><input required spellCheck={false} maxLength={64} placeholder="AG-R-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" value={accountCode} onChange={(event) => setAccountCode(event.target.value.toUpperCase())} /></label><button className="case-secondary" type="submit" disabled={Boolean(busy)}>{c.addCode}</button></form></div>
              <section className="access-list"><h3>{c.accessTitle}</h3>{selected.emailAccess.filter((access) => access.status === "active").map((access) => <div key={access.id}><span><strong>{access.email}</strong><small>{access.role === "owner" ? c.ownerAccess : c.helperAccess}</small></span><button type="button" onClick={() => revoke(selected.id, access.id, "email")}>{c.revoke}</button></div>)}{selected.representativeAccess.map((access) => <div key={access.id}><span><strong>{access.displayName}</strong><small>Account code ···{access.codeSuffix} · {access.status === "active" ? c.active : c.pending}</small></span><button type="button" onClick={() => revoke(selected.id, access.id, "code")}>{c.revoke}</button></div>)}</section>
            </> : <div className="case-audience-note"><span>i</span><p>Możesz pracować z danymi tej osoby, ale nie możesz nadawać dalszego dostępu.</p></div>}
          </article>}
        </div>}

        {dashboard.pendingGrants.length > 0 && <section className="pending-grants"><p className="navigator-eyebrow">{c.pendingTitle}</p><p>{c.pendingText}</p>{dashboard.pendingGrants.map((grant) => <form key={grant.id} onSubmit={(event) => uploadAuthorization(event, grant.id)}><div><strong>{grant.profileName}</strong><span>{grant.representativeName} · kod ···{grant.codeSuffix}</span></div><input required name="authorization" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" /><button className="case-primary" type="submit" disabled={Boolean(busy)}>{busy === `upload-${grant.id}` ? c.loading : c.uploadAuthorization}</button></form>)}</section>}

        <section className="account-security"><h2>{c.securityTitle}</h2><ul>{c.securityPoints.map((point) => <li key={point}>{point}</li>)}</ul></section>
      </section>
    </div>
  );
}

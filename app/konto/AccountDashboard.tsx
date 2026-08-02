"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { getMessages } from "../content";
import type { PortalDashboard } from "../../db/portal";
import SignOutButton from "../components/SignOutButton";
import { ContextChoiceFields, ProfileContextPanel, type ContextValue } from "./ProfileContext";
import ProfileIntake from "./ProfileIntake";
import OrganizationWorkspace from "./OrganizationWorkspace";

const messages = getMessages("pl");
const c = messages.account;

type ActionPayload = Record<string, string | string[]>;
type ProfileFormState = ContextValue & {
  fullName: string;
  birthDate: string;
  nationality: string;
  identifierKind: string;
  identifierValue: string;
};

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
  organization: c.organizationAccess,
};

const caseTypeLabels: Record<string, string> = c.caseTypes;
const caseStatusLabels: Record<string, string> = c.caseStatuses;
const casePriorityLabels: Record<string, string> = c.casePriorities;
function withValue(template: string, key: string, value: string | number) {
  return template.replace(`{${key}}`, String(value));
}

function deadlineText(daysLeft: number | null, status: string, hasDate: boolean) {
  if (status !== "verified" && hasDate) return c.queueDeadlineUnverified;
  if (daysLeft === null) return c.queueDeadlineMissing;
  if (daysLeft < 0) return withValue(c.queueOverdue, "days", Math.abs(daysLeft));
  if (daysLeft === 0) return c.queueToday;
  return withValue(c.queueDays, "days", daysLeft);
}

function DailyQueueGroup({
  title,
  lead,
  items,
  isSelf,
  tone,
}: {
  title: string;
  lead: string;
  items: PortalDashboard["dailyQueue"]["today"];
  isSelf: boolean;
  tone: string;
}) {
  return (
    <section className={`daily-queue-group ${tone}`}>
      <header><div><h3>{title}</h3><p>{lead}</p></div><span>{items.length}</span></header>
      {items.length === 0 ? <p className="daily-queue-empty">{c.dailyQueue.empty}</p> : (
        <div className="daily-queue-items">
          {items.map((item) => (
            <Link key={item.id} href={`/konto/sprawa/${item.id}`}>
              <span className={`priority-dot ${item.deadlineStatus === "verified" && item.daysLeft !== null && item.daysLeft <= 2 ? "deadline-critical" : `priority-${item.priority}`}`} aria-hidden="true" />
              <div>
                <strong>{item.title}</strong>
                <small>{isSelf ? caseStatusLabels[item.status] : `${item.profileName} · ${caseStatusLabels[item.status]}`}</small>
                <em>
                  {deadlineText(item.daysLeft, item.deadlineStatus, Boolean(item.deadlineDate))}
                  {item.dueTaskCount > 0 ? ` · ${withValue(c.dailyQueue.tasksDue, "count", item.dueTaskCount)}` : ""}
                  {item.dueReminderCount > 0 ? ` · ${withValue(c.dailyQueue.remindersDue, "count", item.dueReminderCount)}` : ""}
                  {item.dueTaskCount === 0 && item.nextTaskDate ? ` · ${withValue(c.dailyQueue.nextTask, "date", item.nextTaskDate)}` : ""}
                </em>
              </div>
              <b aria-hidden="true">→</b>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

export default function AccountDashboard({ initialDashboard }: { initialDashboard: PortalDashboard }) {
  const [dashboard, setDashboard] = useState(initialDashboard);
  const isSelf = dashboard.account.mode === "self";
  const [selectedId, setSelectedId] = useState(initialDashboard.profiles[0]?.id ?? "");
  const [showNewProfile, setShowNewProfile] = useState(initialDashboard.canCreateProfiles && initialDashboard.profiles.length === 0);
  const [showNewCase, setShowNewCase] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [copyState, setCopyState] = useState(false);
  const [profileForm, setProfileForm] = useState<ProfileFormState>({
    fullName: initialDashboard.account.mode === "self" ? initialDashboard.account.displayName : "",
    birthDate: "",
    nationality: "",
    identifierKind: "TZTC",
    identifierValue: "",
    currentLocation: "unknown",
    protectionStatus: "unknown",
  });
  const [emailForm, setEmailForm] = useState({ email: "", role: "helper" });
  const [accountCode, setAccountCode] = useState("");
  const [caseForm, setCaseForm] = useState({ caseType: "other", title: "", priority: "normal", deadlineDate: "", deadlineBasis: "", institution: "", caseNumber: "", summary: "" });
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
      setProfileForm({
        fullName: isSelf ? dashboard.account.displayName : "",
        birthDate: "",
        nationality: "",
        identifierKind: "TZTC",
        identifierValue: "",
        currentLocation: "unknown",
        protectionStatus: "unknown",
      });
      setShowNewProfile(false);
    }
  }

  async function updateContext(profileId: string, value: ContextValue) {
    return Boolean(await send("update_context", { profileId, ...value }));
  }

  async function submitIntake(payload: { profileId: string; problemKeys: string[]; knownDeadline: string; notes: string }) {
    return Boolean(await send("submit_intake", payload));
  }

  async function addEmail(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    if (await send("add_email", { profileId: selected.id, ...emailForm })) setEmailForm({ email: "", role: "helper" });
  }

  async function createCase(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    const previousIds = new Set(selected.cases.map((portalCase) => portalCase.id));
    const updated = await send("create_case", { profileId: selected.id, ...caseForm });
    if (!updated) return;
    const updatedProfile = updated.profiles.find((profile) => profile.id === selected.id);
    const created = updatedProfile?.cases.find((portalCase) => !previousIds.has(portalCase.id));
    setCaseForm({ caseType: "other", title: "", priority: "normal", deadlineDate: "", deadlineBasis: "", institution: "", caseNumber: "", summary: "" });
    setShowNewCase(false);
    if (created) window.location.assign(`/konto/sprawa/${created.id}`);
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
    if (!dashboard.representative) return;
    try {
      await navigator.clipboard.writeText(dashboard.representative.accountCode);
      setCopyState(true);
      window.setTimeout(() => setCopyState(false), 1600);
    } catch {
      setError("Nie udało się skopiować kodu. Zaznacz go i skopiuj ręcznie.");
    }
  }

  async function markNotification(notificationId: string) {
    await send("mark_notification_read", { notificationId });
  }

  async function openNotification(notificationId: string, caseId: string) {
    const notification = dashboard.notifications.find((item) => item.id === notificationId);
    if (notification && !notification.readAt) await markNotification(notificationId);
    window.location.assign(`/konto/sprawa/${caseId}`);
  }

  function openOrganizationProfile(profileId: string) {
    setSelectedId(profileId);
    window.requestAnimationFrame(() => document.getElementById("profile-workspace")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  const dailyQueueGroups = [
    { key: "today", tone: "today", title: c.dailyQueue.todayTitle, lead: c.dailyQueue.todayLead, items: dashboard.dailyQueue.today },
    { key: "next", tone: "next", title: c.dailyQueue.nextTitle, lead: c.dailyQueue.nextLead, items: dashboard.dailyQueue.nextSevenDays },
    { key: "verify", tone: "verify", title: c.dailyQueue.verifyTitle, lead: c.dailyQueue.verifyLead, items: dashboard.dailyQueue.needsVerification },
    { key: "later", tone: "later", title: c.dailyQueue.laterTitle, lead: c.dailyQueue.laterLead, items: dashboard.dailyQueue.later },
  ];

  return (
    <div className="account-shell">
      <aside className="account-sidebar">
        <Link className="navigator-home-link" href="/"><span aria-hidden="true">←</span> Strona główna</Link>
        <div className="account-identity"><span>ZALOGOWANE KONTO</span><strong>{dashboard.account.displayName}</strong><small>{dashboard.account.email}</small><div className="account-role-list"><em>{isSelf ? "Własna sprawa" : "Pomagam innym"}</em></div><SignOutButton /></div>
        {!isSelf && dashboard.representative && <div className="account-code-card"><span>{c.accountCodeTitle}</span><code>{dashboard.representative.accountCode}</code><p>{c.accountCodeText}</p><div><button type="button" onClick={copyCode}>{copyState ? c.copiedCode : c.copyCode}</button><button type="button" onClick={rotateCode}>{c.rotateCode}</button></div></div>}
      </aside>

      <section className="account-main">
        <div className="account-heading"><p className="navigator-eyebrow">{isSelf ? "TWOJE KONTO" : c.dashboardEyebrow}</p><h1>{isSelf ? "Twoja sprawa." : c.dashboardTitle}</h1><p>{isSelf ? "W tym koncie widzisz wyłącznie swój profil, swoje dokumenty, terminy i kolejne kroki. Nie możesz tworzyć profili innych osób." : c.dashboardLead}</p><div className="navigator-privacy"><span>✓</span><div><strong>Prywatny magazyn danych</strong><p>{c.privacy}</p></div></div></div>

        <section className="account-notification-center">
          <header>
            <div>
              <p className="navigator-eyebrow">{c.notifications.eyebrow}</p>
              <h2>{c.notifications.title}</h2>
              <p>{c.notifications.lead}</p>
            </div>
            <div className="notification-count">
              <strong>{dashboard.unreadNotificationCount}</strong>
              <span>{withValue(c.notifications.unread, "count", dashboard.unreadNotificationCount)}</span>
            </div>
          </header>
          {dashboard.notifications.length === 0 ? <p className="notification-empty">{c.notifications.empty}</p> : (
            <div className="notification-list">
              {dashboard.notifications.slice(0, 10).map((notification) => (
                <article key={notification.id} className={notification.readAt ? "read" : "unread"}>
                  <span aria-hidden="true">{notification.kind === "deadline_unverified" ? "?" : "!"}</span>
                  <div>
                    <strong>{c.notifications.kinds[notification.kind]}</strong>
                    <small>{isSelf ? notification.caseTitle : `${notification.profileName} · ${notification.caseTitle}`}</small>
                    {notification.dueOn && <em>{withValue(c.notifications.dueOn, "date", notification.dueOn)}</em>}
                  </div>
                  <div>
                    {!notification.readAt && <button type="button" onClick={() => markNotification(notification.id)} disabled={Boolean(busy)}>{c.notifications.markRead}</button>}
                    <button type="button" onClick={() => openNotification(notification.id, notification.caseId)}>{c.notifications.openCase} →</button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {dashboard.unreadNotificationCount > 0 && (
            <button className="notification-mark-all" type="button" onClick={() => send("mark_all_notifications_read")} disabled={Boolean(busy)}>
              {c.notifications.markAllRead}
            </button>
          )}
        </section>

        <section className="daily-queue">
          <header>
            <div><p className="navigator-eyebrow">{c.dailyQueue.eyebrow}</p><h2>{c.dailyQueue.title}</h2><p>{c.dailyQueue.lead}</p></div>
            <time>{withValue(c.dailyQueue.generatedOn, "date", dashboard.dailyQueue.generatedOn)}</time>
          </header>
          <div className="daily-queue-grid">
            {dailyQueueGroups.map(({ key, ...group }) => <DailyQueueGroup key={key} {...group} isSelf={isSelf} />)}
          </div>
        </section>

        {!isSelf && <OrganizationWorkspace dashboard={dashboard} busy={busy} send={send} onOpenProfile={openOrganizationProfile} />}

        <div className="account-toolbar" id="profile-workspace"><h2>{isSelf ? "Twój profil" : c.profilesTitle}</h2>{dashboard.canCreateProfiles && <button type="button" className="case-primary" onClick={() => setShowNewProfile((current) => !current)}>{isSelf ? "Uzupełnij swój profil" : c.newProfile}<span>+</span></button>}</div>

        {showNewProfile && (
          <form className="account-form-panel onboarding-form" onSubmit={createProfile}>
            <div className="onboarding-form-heading">
              <p className="navigator-eyebrow">{c.onboarding.eyebrow}</p>
              <h2>{isSelf ? c.onboarding.selfTitle : c.onboarding.helperTitle}</h2>
              <p>{isSelf ? c.onboarding.selfLead : c.onboarding.helperLead}</p>
            </div>
            <section className="onboarding-identity-block">
              <div><span>1</span><h3>{c.onboarding.identityTitle}</h3><p>{c.onboarding.identityLead}</p></div>
              <div className="case-form-grid two">
                <label className="case-field"><span>{isSelf ? "Imię i nazwisko" : c.fullName} *</span><input required autoComplete="name" maxLength={140} value={profileForm.fullName} onChange={(event) => setProfileForm({ ...profileForm, fullName: event.target.value })} /></label>
                <label className="case-field"><span>{c.birthDate} *</span><input required type="date" min="1900-01-01" value={profileForm.birthDate} onChange={(event) => setProfileForm({ ...profileForm, birthDate: event.target.value })} /></label>
                <label className="case-field"><span>{c.nationality} *</span><input required maxLength={80} value={profileForm.nationality} onChange={(event) => setProfileForm({ ...profileForm, nationality: event.target.value })} /></label>
                <label className="case-field"><span>{c.identifierKind} *</span><select value={profileForm.identifierKind} onChange={(event) => setProfileForm({ ...profileForm, identifierKind: event.target.value, identifierValue: event.target.value === "NONE" ? "" : profileForm.identifierValue })}><option value="TZTC">TZTC</option><option value="DPU">Numer DPU</option><option value="SYSTEM">Numer systemowy</option><option value="OTHER">Inny</option><option value="NONE">{c.noIdentifier}</option></select></label>
                {profileForm.identifierKind !== "NONE" && <label className="case-field"><span>{c.identifierValue} *</span><input required maxLength={80} value={profileForm.identifierValue} onChange={(event) => setProfileForm({ ...profileForm, identifierValue: event.target.value })} /></label>}
              </div>
            </section>
            <ContextChoiceFields
              value={{ currentLocation: profileForm.currentLocation, protectionStatus: profileForm.protectionStatus }}
              onChange={(value) => setProfileForm({ ...profileForm, ...value })}
              idPrefix="new-profile"
              self={isSelf}
            />
            <button type="submit" className="case-primary" disabled={Boolean(busy) || profileForm.currentLocation === "unknown" || profileForm.protectionStatus === "unknown"}>{busy === "create_profile" ? c.loading : isSelf ? c.onboarding.saveProfileSelf : c.onboarding.saveProfileHelper}<span>→</span></button>
          </form>
        )}

        {error && <p className="case-error account-error">{error}</p>}

        {!dashboard.profiles.length ? !showNewProfile && <div className="account-empty"><p>{isSelf ? "Uzupełnij swój profil, aby rozpocząć." : c.noProfiles}</p></div> : <div className={`account-grid${isSelf ? " account-grid-self" : ""}`}>{!isSelf && <div className="profile-list" role="list">{dashboard.profiles.map((profile) => <button type="button" key={profile.id} className={selected?.id === profile.id ? "selected" : ""} onClick={() => setSelectedId(profile.id)}><span><strong>{profile.fullName}</strong><small>{profile.birthDate} · {profile.identifierKind === "NONE" ? c.noIdentifier : `${profile.identifierKind}: ${profile.identifierValue}`}</small></span><em>{accessRoleLabels[profile.accessRole]}</em></button>)}</div>}
          {selected && <article className="profile-detail"><div className="profile-person-header"><span>{isSelf ? "Twój profil" : accessRoleLabels[selected.accessRole]}</span><h2>{selected.fullName}</h2><p>{selected.birthDate} · {selected.nationality}</p><strong>{selected.identifierKind === "NONE" ? c.noIdentifier : `${selected.identifierKind}: ${selected.identifierValue}`}</strong><small>{selected.protectionStatus === "not_in_procedure" ? c.onboarding.outsideProcedureTitle : stageLabels[selected.procedureStage]}</small></div>
            <ProfileContextPanel
              key={`${selected.id}-${selected.currentLocation}-${selected.protectionStatus}`}
              profileId={selected.id}
              initialValue={{ currentLocation: selected.currentLocation, protectionStatus: selected.protectionStatus }}
              self={isSelf}
              onSave={updateContext}
            />
            {selected.currentLocation !== "unknown" && selected.protectionStatus !== "unknown" && (
              <ProfileIntake
                key={`${selected.id}-${selected.latestIntake?.id ?? "new"}`}
                profile={selected}
                self={isSelf}
                busy={busy === "submit_intake"}
                onSubmit={submitIntake}
              />
            )}
            <section className="profile-cases"><div className="profile-cases-heading"><h3>{isSelf ? "Twoje sprawy" : c.casesTitle}</h3><button type="button" className="case-secondary" onClick={() => setShowNewCase((current) => !current)}>{c.newCase}</button></div>
              {showNewCase && <form className="new-case-form" onSubmit={createCase}><p>{c.newCaseLead}</p><div className="case-form-grid two"><label className="case-field"><span>{c.caseType} *</span><select value={caseForm.caseType} onChange={(event) => setCaseForm({ ...caseForm, caseType: event.target.value })}>{Object.entries(caseTypeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className="case-field"><span>{c.casePriority} *</span><select value={caseForm.priority} onChange={(event) => setCaseForm({ ...caseForm, priority: event.target.value })}>{Object.entries(casePriorityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className="case-field"><span>{c.caseTitle} *</span><input required maxLength={180} value={caseForm.title} onChange={(event) => setCaseForm({ ...caseForm, title: event.target.value })} /></label><label className="case-field"><span>{c.deadlineDate}</span><input type="date" value={caseForm.deadlineDate} onChange={(event) => setCaseForm({ ...caseForm, deadlineDate: event.target.value })} /></label><label className="case-field"><span>{c.deadlineBasis}</span><input maxLength={240} placeholder={c.deadlineBasisPlaceholder} value={caseForm.deadlineBasis} onChange={(event) => setCaseForm({ ...caseForm, deadlineBasis: event.target.value })} /></label><label className="case-field"><span>{c.institution}</span><input maxLength={160} value={caseForm.institution} onChange={(event) => setCaseForm({ ...caseForm, institution: event.target.value })} /></label><label className="case-field"><span>{c.caseNumber}</span><input maxLength={100} value={caseForm.caseNumber} onChange={(event) => setCaseForm({ ...caseForm, caseNumber: event.target.value })} /></label><label className="case-field"><span>{c.caseSummary}</span><textarea maxLength={3000} value={caseForm.summary} onChange={(event) => setCaseForm({ ...caseForm, summary: event.target.value })} /></label></div><button className="case-primary" type="submit" disabled={Boolean(busy)}>{busy === "create_case" ? c.loading : c.createCase}<span>→</span></button></form>}
              {selected.cases.length === 0 ? <p className="profile-cases-empty">{c.noCases}</p> : <div className="profile-case-list">{selected.cases.map((portalCase) => <Link key={portalCase.id} href={`/konto/sprawa/${portalCase.id}`} className={`profile-case priority-${portalCase.priority}`}><span>{caseTypeLabels[portalCase.caseType]}</span><strong>{portalCase.title}</strong><small>{caseStatusLabels[portalCase.status]} · {casePriorityLabels[portalCase.priority]}</small><em>{portalCase.deadlineStatus === "verified" ? portalCase.deadlineDate : portalCase.deadlineDate ? c.queueDeadlineUnverified : c.queueDeadlineMissing} · {withValue(c.tasksOpen, "count", portalCase.openTaskCount)} · {withValue(c.documentsMissing, "count", portalCase.missingDocumentCount)}</em><b>{c.openCase} →</b></Link>)}</div>}
            </section>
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

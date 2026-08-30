"use client";

import Link from "next/link";
import { useState } from "react";
import { getLegacyWorkspaceMessages } from "../content";
import type { PortalDashboard } from "../../db/portal";

const accountMessages = getLegacyWorkspaceMessages().account;
const c = accountMessages.organization;
const caseStatusLabels: Record<string, string> = accountMessages.caseStatuses;

type ActionPayload = Record<string, string | string[]>;

export default function OrganizationWorkspace({
  dashboard,
  busy,
  send,
  onOpenProfile,
}: {
  dashboard: PortalDashboard;
  busy: string;
  send: (action: string, payload?: ActionPayload) => Promise<PortalDashboard | null>;
  onOpenProfile: (profileId: string) => void;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const [organizationForm, setOrganizationForm] = useState({ name: "", kind: "volunteer_group" });
  const [memberCodes, setMemberCodes] = useState<Record<string, string>>({});
  const [memberRoles, setMemberRoles] = useState<Record<string, string>>({});
  const [profileChoices, setProfileChoices] = useState<Record<string, string>>({});
  const [queueTabs, setQueueTabs] = useState<Record<string, "mine" | "unassigned" | "all">>({});

  async function createOrganization(event: React.FormEvent) {
    event.preventDefault();
    if (await send("create_organization", organizationForm)) {
      setOrganizationForm({ name: "", kind: "volunteer_group" });
      setShowCreate(false);
    }
  }

  async function addMember(event: React.FormEvent, organizationId: string) {
    event.preventDefault();
    const accountCode = memberCodes[organizationId] ?? "";
    const role = memberRoles[organizationId] ?? "case_worker";
    if (await send("add_organization_member", { organizationId, accountCode, role })) {
      setMemberCodes((current) => ({ ...current, [organizationId]: "" }));
    }
  }

  async function removeMember(organizationId: string, membershipId: string) {
    if (!window.confirm(c.removeMemberQuestion)) return;
    await send("revoke_organization_member", { organizationId, membershipId });
  }

  async function addProfile(event: React.FormEvent, organizationId: string, fallbackProfileId: string) {
    event.preventDefault();
    const profileId = profileChoices[organizationId] ?? fallbackProfileId;
    if (!profileId) return;
    if (await send("add_organization_profile", { organizationId, profileId })) {
      setProfileChoices((current) => ({ ...current, [organizationId]: "" }));
    }
  }

  async function removeProfile(organizationId: string, accessId: string) {
    if (!window.confirm(c.removeProfileQuestion)) return;
    await send("remove_organization_profile", { organizationId, accessId });
  }

  return (
    <section className="organization-workspace">
      <header>
        <div>
          <p className="navigator-eyebrow">{c.eyebrow}</p>
          <h2>{c.title}</h2>
          <p>{c.lead}</p>
        </div>
        <button type="button" className="case-primary" onClick={() => setShowCreate((current) => !current)}>
          {showCreate ? c.cancel : c.create}<span>{showCreate ? "×" : "+"}</span>
        </button>
      </header>

      {showCreate && (
        <form className="organization-create-form" onSubmit={createOrganization}>
          <div><h3>{c.createTitle}</h3><p>{c.createLead}</p></div>
          <label className="case-field"><span>{c.name}</span><input required minLength={2} maxLength={120} value={organizationForm.name} onChange={(event) => setOrganizationForm({ ...organizationForm, name: event.target.value })} /></label>
          <label className="case-field"><span>{c.kind}</span><select value={organizationForm.kind} onChange={(event) => setOrganizationForm({ ...organizationForm, kind: event.target.value })}>{Object.entries(c.kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <button className="case-secondary" type="submit" disabled={Boolean(busy)}>{c.save}</button>
        </form>
      )}

      {dashboard.organizations.length === 0 ? <p className="organization-empty">{c.empty}</p> : (
        <div className="organization-list">
          {dashboard.organizations.map((organization) => {
            const availableProfiles = dashboard.profiles.filter((profile) =>
              profile.accessRole === "creator"
              && !organization.profiles.some((shared) => shared.profileId === profile.id));
            const chosenProfileId = profileChoices[organization.id] ?? availableProfiles[0]?.id ?? "";
            const queueTab = queueTabs[organization.id] ?? "mine";
            const queue = organization.caseQueue[queueTab];
            return (
              <article className="organization-card" key={organization.id}>
                <header>
                  <div><span>{c.kinds[organization.kind]}</span><h3>{organization.name}</h3><em>{c.roles[organization.role]}</em></div>
                  <div><strong>{c.memberCount.replace("{count}", String(organization.members.length))}</strong><strong>{c.profileCount.replace("{count}", String(organization.profiles.length))}</strong></div>
                </header>
                <section className="organization-case-queue">
                  <div className="organization-queue-heading">
                    <div><p className="navigator-eyebrow">{c.queue.eyebrow}</p><h4>{c.queue.title}</h4><p>{c.queue.lead}</p></div>
                    <nav aria-label={c.queue.tabsLabel}>
                      {(["mine", "unassigned", "all"] as const).map((tab) => (
                        <button key={tab} type="button" className={queueTab === tab ? "active" : ""} onClick={() => setQueueTabs((current) => ({ ...current, [organization.id]: tab }))}>
                          {c.queue.tabs[tab]} <span>{organization.caseQueue[tab].length}</span>
                        </button>
                      ))}
                    </nav>
                  </div>
                  {queue.length === 0 ? <p className="organization-queue-empty">{c.queue.empty[queueTab]}</p> : (
                    <div className="organization-queue-list">
                      {queue.map((portalCase) => (
                        <Link href={`/konto/sprawa/${portalCase.id}`} key={portalCase.id}>
                          <span className={`priority-${portalCase.priority}`} aria-hidden="true" />
                          <div><small>{portalCase.profileName}</small><strong>{portalCase.title}</strong><em>{caseStatusLabels[portalCase.status] ?? portalCase.status} · {c.queue.tasks.replace("{count}", String(portalCase.openTaskCount))}</em></div>
                          <div><b>{portalCase.assignedToName ?? c.queue.unassigned}</b><small>{portalCase.deadlineStatus === "verified" && portalCase.deadlineDate ? c.queue.deadline.replace("{date}", portalCase.deadlineDate) : c.queue.noVerifiedDeadline}</small><i>{c.queue.open} →</i></div>
                        </Link>
                      ))}
                    </div>
                  )}
                </section>
                <div className="organization-card-grid">
                  <section className="organization-members">
                    <h4>{c.members}</h4>
                    <div className="organization-member-list">
                      {organization.members.map((member) => (
                        <div key={member.membershipId}>
                          <span><strong>{member.displayName}{member.isCurrentAccount ? ` · ${c.you}` : ""}</strong><small>{c.roles[member.role]} · {c.codeSuffix.replace("{suffix}", member.codeSuffix)}</small></span>
                          {member.canRemove && <button type="button" onClick={() => removeMember(organization.id, member.membershipId)} disabled={Boolean(busy)}>{c.removeMember}</button>}
                        </div>
                      ))}
                    </div>
                    {organization.canManageMembers && (
                      <form className="organization-inline-form" onSubmit={(event) => addMember(event, organization.id)}>
                        <div><h5>{c.addMemberTitle}</h5><p>{c.addMemberLead}</p></div>
                        <label className="case-field"><span>{c.accountCode}</span><input required spellCheck={false} maxLength={64} placeholder="AG-R-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" value={memberCodes[organization.id] ?? ""} onChange={(event) => setMemberCodes((current) => ({ ...current, [organization.id]: event.target.value.toUpperCase() }))} /></label>
                        <label className="case-field"><span>{c.memberRole}</span><select value={memberRoles[organization.id] ?? "case_worker"} onChange={(event) => setMemberRoles((current) => ({ ...current, [organization.id]: event.target.value }))}><option value="case_worker">{c.roles.case_worker}</option>{organization.canAddAdmin && <option value="admin">{c.roles.admin}</option>}</select></label>
                        <button className="case-secondary" type="submit" disabled={Boolean(busy)}>{c.addMember}</button>
                      </form>
                    )}
                  </section>

                  <section className="organization-profiles">
                    <h4>{c.profiles}</h4>
                    {organization.profiles.length === 0 ? <p className="organization-panel-empty">{c.noProfiles}</p> : (
                      <div className="organization-profile-list">
                        {organization.profiles.map((profile) => (
                          <div key={profile.accessId}>
                            <span><strong>{profile.fullName}</strong><small>{c.cases.replace("{count}", String(profile.caseCount))}</small></span>
                            <div><button type="button" onClick={() => onOpenProfile(profile.profileId)}>{c.openProfile}</button>{profile.canRemove && <button type="button" onClick={() => removeProfile(organization.id, profile.accessId)} disabled={Boolean(busy)}>{c.removeProfile}</button>}</div>
                          </div>
                        ))}
                      </div>
                    )}
                    <form className="organization-inline-form" onSubmit={(event) => addProfile(event, organization.id, availableProfiles[0]?.id ?? "")}>
                      <div><h5>{c.attachTitle}</h5><p>{c.attachLead}</p></div>
                      {availableProfiles.length === 0 ? <p className="organization-panel-empty">{c.noAvailableProfiles}</p> : <><label className="case-field"><span>{c.chooseProfile}</span><select value={chosenProfileId} onChange={(event) => setProfileChoices((current) => ({ ...current, [organization.id]: event.target.value }))}>{availableProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.fullName}</option>)}</select></label><button className="case-secondary" type="submit" disabled={Boolean(busy)}>{c.attachProfile}</button></>}
                    </form>
                    <div className="organization-warning"><span>!</span><p>{c.authorizationWarning}</p></div>
                  </section>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}


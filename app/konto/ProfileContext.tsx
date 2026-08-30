"use client";

import Link from "next/link";
import { useState } from "react";
import { getLegacyWorkspaceMessages } from "../content";
import type { CurrentLocation, ProtectionStatus } from "../../db/portal";

const c = getLegacyWorkspaceMessages().account.onboarding;

export type ContextValue = {
  currentLocation: CurrentLocation;
  protectionStatus: ProtectionStatus;
};

type ConcreteContext = {
  currentLocation: Exclude<CurrentLocation, "unknown">;
  protectionStatus: Exclude<ProtectionStatus, "unknown">;
};

type Choice = {
  value: string;
  title: string;
  text: string;
};

function ChoiceGroup({
  name,
  title,
  lead,
  value,
  choices,
  onChange,
}: {
  name: string;
  title: string;
  lead: string;
  value: string;
  choices: Choice[];
  onChange: (value: string) => void;
}) {
  return (
    <fieldset className="onboarding-choice-block">
      <legend>{title}</legend>
      <p>{lead}</p>
      <div className="onboarding-choice-grid">
        {choices.map((choice) => (
          <label key={choice.value} className={value === choice.value ? "selected" : ""}>
            <input
              required
              type="radio"
              name={name}
              value={choice.value}
              checked={value === choice.value}
              onChange={() => onChange(choice.value)}
            />
            <span aria-hidden="true" />
            <strong>{choice.title}</strong>
            <small>{choice.text}</small>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ContextChoiceFields({
  value,
  onChange,
  idPrefix,
  self,
}: {
  value: ContextValue;
  onChange: (value: ContextValue) => void;
  idPrefix: string;
  self: boolean;
}) {
  return (
    <div className="onboarding-context-fields">
      <ChoiceGroup
        name={`${idPrefix}-location`}
        title={self ? c.locationSelfTitle : c.locationTitle}
        lead={c.locationLead}
        value={value.currentLocation}
        choices={[
          { value: "at_liberty", title: c.atLibertyTitle, text: c.atLibertyText },
          { value: "detained", title: c.detainedTitle, text: c.detainedText },
        ]}
        onChange={(currentLocation) => onChange({ ...value, currentLocation: currentLocation as CurrentLocation })}
      />
      <ChoiceGroup
        name={`${idPrefix}-protection`}
        title={self ? c.protectionSelfTitle : c.protectionTitle}
        lead={c.protectionLead}
        value={value.protectionStatus}
        choices={[
          { value: "in_procedure", title: c.inProcedureTitle, text: c.inProcedureText },
          { value: "not_in_procedure", title: c.outsideProcedureTitle, text: c.outsideProcedureText },
        ]}
        onChange={(protectionStatus) => onChange({ ...value, protectionStatus: protectionStatus as ProtectionStatus })}
      />
    </div>
  );
}

function concrete(value: ContextValue): value is ConcreteContext {
  return value.currentLocation !== "unknown" && value.protectionStatus !== "unknown";
}

function routeFor(value: ConcreteContext) {
  if (value.currentLocation === "detained" && value.protectionStatus === "in_procedure") {
    return { content: c.routes.detainedInProcedure, href: "/sprawa/detencja", urgent: true };
  }
  if (value.currentLocation === "detained") {
    return { content: c.routes.detainedOutsideProcedure, href: "/sprawa/detencja", urgent: true };
  }
  if (value.protectionStatus === "in_procedure") {
    return { content: c.routes.libertyInProcedure, href: "/navigator", urgent: false };
  }
  return { content: c.routes.libertyOutsideProcedure, href: "/navigator", urgent: false };
}

export function ProfileContextPanel({
  profileId,
  initialValue,
  self,
  onSave,
}: {
  profileId: string;
  initialValue: ContextValue;
  self: boolean;
  onSave: (profileId: string, value: ConcreteContext) => Promise<boolean>;
}) {
  const [value, setValue] = useState<ContextValue>(initialValue);
  const [editing, setEditing] = useState(!concrete(initialValue));
  const route = concrete(initialValue) ? routeFor(initialValue) : null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!concrete(value)) return;
    if (await onSave(profileId, value)) setEditing(false);
  }

  if (editing) {
    return (
      <form className="profile-context-editor" onSubmit={submit}>
        <div className="profile-context-heading">
          <div>
            <p className="navigator-eyebrow">{c.eyebrow}</p>
            <h3>{self ? c.selfTitle : c.helperTitle}</h3>
            <p>{self ? c.selfLead : c.helperLead}</p>
          </div>
          {concrete(initialValue) && <button className="case-secondary" type="button" onClick={() => { setValue(initialValue); setEditing(false); }}>{c.cancel}</button>}
        </div>
        <ContextChoiceFields value={value} onChange={setValue} idPrefix={`context-${profileId}`} self={self} />
        {!concrete(value) && <p className="context-incomplete">{c.incomplete}</p>}
        <button className="case-primary" type="submit" disabled={!concrete(value)}>{c.saveContext}<span>→</span></button>
      </form>
    );
  }

  if (!route) return null;
  return (
    <section className={`profile-route-card${route.urgent ? " urgent" : ""}`}>
      <div className="profile-route-heading">
        <div><span>{route.content.label}</span><h3>{route.content.title}</h3></div>
        <button className="case-secondary" type="button" onClick={() => setEditing(true)}>{c.editContext}</button>
      </div>
      <p>{route.content.text}</p>
      <ol>{route.content.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      <Link className="case-primary" href={route.href}>{route.content.action}<span>→</span></Link>
    </section>
  );
}


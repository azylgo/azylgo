"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { v118SupplementalPl } from "../content/v118-supplemental-pl";
import type { V118WorkspaceState } from "../../db/v118";
import {
  supplementalSteps,
  type V118SupplementalInput,
  type V118YesNoUnknown,
  type V118IntentForm,
  type V118ReturnAppeal,
} from "../../lib/v118-supplemental";
import styles from "./V118.module.css";

const c = v118SupplementalPl.interview;

type StepKey = "detention_place" | "detention_order" | "return_decision" | "protection_intent" | "details" | "summary";

function observationValue(state: V118WorkspaceState, key: string) {
  return state.observations.find((item) => item.key === key)?.value;
}

function initialInput(state: V118WorkspaceState): V118SupplementalInput {
  const string = (key: string) => {
    const value = observationValue(state, key);
    return typeof value === "string" ? value : "";
  };
  const yesNo = (key: string): V118YesNoUnknown => {
    const value = string(key);
    return value === "yes" || value === "no" ? value : "unknown";
  };
  const appeal = string("return.appeal_reported");
  const intentForm = string("protection.intent_form_reported");
  return {
    profileId: state.profileId ?? "",
    detentionCentre: string("detention.centre_reported"),
    detentionLatestOrderKnown: yesNo("detention.latest_order_known"),
    detentionLatestOrderDate: string("detention.latest_order_date_reported"),
    detentionOrderAvailable: yesNo("detention.order_copy_available"),
    returnDecisionReported: yesNo("return.decision_reported"),
    returnAppealReported: appeal === "yes" || appeal === "no" || appeal === "unknown" ? appeal : "not_applicable",
    protectionIntentDate: string("protection.intent_date_reported"),
    protectionIntentForm: intentForm === "oral" || intentForm === "written" || intentForm === "both" ? intentForm : "unknown",
    protectionIntentRecipient: string("protection.intent_recipient_reported"),
    protectionIntentEvidence: yesNo("protection.intent_evidence_reported"),
    additionalDetails: string("supplemental.additional_details"),
  };
}

function ChoiceGroup({
  name,
  value,
  values,
  onChange,
}: {
  name: string;
  value: string;
  values: readonly string[];
  onChange: (value: string) => void;
}) {
  return (
    <div className={styles.choiceGrid}>
      {values.map((item) => (
        <label className={`${styles.choiceCard} ${value === item ? styles.selected : ""}`} key={item}>
          <input type="radio" name={name} checked={value === item} onChange={() => onChange(item)} />
          <span className={styles.choiceMark} aria-hidden="true" />
          <span><strong>{c.answers[item as keyof typeof c.answers] ?? item}</strong></span>
        </label>
      ))}
    </div>
  );
}

export default function V118SupplementalInterview({ initialState }: { initialState: V118WorkspaceState }) {
  const steps = useMemo(() => supplementalSteps(initialState.onboarding) as StepKey[], [initialState.onboarding]);
  const [input, setInput] = useState(() => initialInput(initialState));
  const [stepIndex, setStepIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);
  const step = steps[stepIndex] ?? "summary";

  function update<K extends keyof V118SupplementalInput>(key: K, value: V118SupplementalInput[K]) {
    setInput((current) => ({ ...current, [key]: value }));
    setError("");
  }

  async function next() {
    if (stepIndex < steps.length - 1) {
      setStepIndex((current) => current + 1);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/portal/v118/reconstruction", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || c.error);
      window.location.assign("/konto");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.error);
      window.requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setBusy(false);
    }
  }

  const summaryEntries = Object.entries(c.summaryLabels).flatMap(([key, label]) => {
    const value = input[key as keyof V118SupplementalInput];
    if (value === "" || value === "not_applicable") return [];
    const text = typeof value === "string" && value in c.answers
      ? c.answers[value as keyof typeof c.answers]
      : String(value);
    return [{ key, label, text }];
  });

  return (
    <section className={styles.onboardingShell} aria-labelledby="supplemental-title">
      <Link className={styles.textButton} href="/konto">{v118SupplementalPl.chrome.backToOffice}</Link>
      <div className={styles.onboardingIntro}>
        <p className={styles.eyebrow}>{c.eyebrow}</p>
        <h1 id="supplemental-title">{c.title}</h1>
        <p>{c.lead}</p>
      </div>
      <div className={styles.progress}>
        <span>{c.progress.replace("{current}", String(stepIndex + 1)).replace("{total}", String(steps.length))}</span>
        <div><i style={{ inlineSize: `${((stepIndex + 1) / Math.max(steps.length, 1)) * 100}%` }} /></div>
      </div>
      <div className={styles.questionCard}>
        {step === "detention_place" && (
          <><h2>{c.steps.detention_place.title}</h2><p>{c.steps.detention_place.lead}</p><label className={styles.field}><span>{c.steps.detention_place.label}</span><input autoFocus maxLength={200} value={input.detentionCentre} placeholder={c.steps.detention_place.placeholder} onChange={(event) => update("detentionCentre", event.target.value)} /></label></>
        )}
        {step === "detention_order" && (
          <>
            <h2>{c.steps.detention_order.title}</h2><p>{c.steps.detention_order.lead}</p>
            <h3>{c.steps.detention_order.known}</h3><ChoiceGroup name="order-known" value={input.detentionLatestOrderKnown} values={["yes", "no", "unknown"]} onChange={(value) => update("detentionLatestOrderKnown", value as V118YesNoUnknown)} />
            <label className={styles.field}><span>{c.steps.detention_order.date}</span><input type="date" max={new Date().toISOString().slice(0, 10)} value={input.detentionLatestOrderDate} onChange={(event) => update("detentionLatestOrderDate", event.target.value)} /></label>
            <h3>{c.steps.detention_order.available}</h3><ChoiceGroup name="order-copy" value={input.detentionOrderAvailable} values={["yes", "no", "unknown"]} onChange={(value) => update("detentionOrderAvailable", value as V118YesNoUnknown)} />
          </>
        )}
        {step === "return_decision" && (
          <>
            <h2>{c.steps.return_decision.title}</h2><p>{c.steps.return_decision.lead}</p>
            <h3>{c.steps.return_decision.decision}</h3><ChoiceGroup name="return-decision" value={input.returnDecisionReported} values={["yes", "no", "unknown"]} onChange={(value) => update("returnDecisionReported", value as V118YesNoUnknown)} />
            {input.returnDecisionReported === "yes" && <><h3>{c.steps.return_decision.appeal}</h3><ChoiceGroup name="return-appeal" value={input.returnAppealReported} values={["yes", "no", "unknown"]} onChange={(value) => update("returnAppealReported", value as V118ReturnAppeal)} /></>}
          </>
        )}
        {step === "protection_intent" && (
          <>
            <h2>{c.steps.protection_intent.title}</h2><p>{c.steps.protection_intent.lead}</p>
            <label className={styles.field}><span>{c.steps.protection_intent.date}</span><input type="date" max={new Date().toISOString().slice(0, 10)} value={input.protectionIntentDate} onChange={(event) => update("protectionIntentDate", event.target.value)} /></label>
            <h3>{c.steps.protection_intent.form}</h3><ChoiceGroup name="intent-form" value={input.protectionIntentForm} values={["oral", "written", "both", "unknown"]} onChange={(value) => update("protectionIntentForm", value as V118IntentForm)} />
            <label className={styles.field}><span>{c.steps.protection_intent.recipient}</span><textarea maxLength={500} rows={4} value={input.protectionIntentRecipient} placeholder={c.steps.protection_intent.recipientPlaceholder} onChange={(event) => update("protectionIntentRecipient", event.target.value)} /></label>
            <h3>{c.steps.protection_intent.evidence}</h3><ChoiceGroup name="intent-evidence" value={input.protectionIntentEvidence} values={["yes", "no", "unknown"]} onChange={(value) => update("protectionIntentEvidence", value as V118YesNoUnknown)} />
          </>
        )}
        {step === "details" && (
          <><h2>{c.steps.details.title}</h2><p>{c.steps.details.lead}</p><label className={styles.field}><span>{c.steps.details.label}</span><textarea autoFocus maxLength={2000} rows={7} value={input.additionalDetails} placeholder={c.steps.details.placeholder} onChange={(event) => update("additionalDetails", event.target.value)} /></label></>
        )}
        {step === "summary" && (
          <><h2>{c.steps.summary.title}</h2><p>{c.steps.summary.lead}</p><dl className={styles.summaryList}>{summaryEntries.map((entry) => <div key={entry.key}><dt>{entry.label}</dt><dd>{entry.text}</dd></div>)}</dl></>
        )}
        {error && <div ref={errorRef} tabIndex={-1} className={styles.error} role="alert">{error}</div>}
        <div className={styles.actions}>
          {stepIndex > 0 && <button className={styles.secondaryButton} type="button" onClick={() => setStepIndex((current) => current - 1)} disabled={busy}>{c.back}</button>}
          <button className={styles.primaryButton} type="button" onClick={next} disabled={busy}>{busy ? c.saving : step === "summary" ? c.save : c.next}<span aria-hidden="true">→</span></button>
        </div>
      </div>
    </section>
  );
}

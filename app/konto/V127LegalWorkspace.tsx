"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { v127LegalMessage, v127LegalWorkspacePl } from "../content/v127-legal-workspace-pl";
import {
  defaultV127AddressDraftFields,
  renderV127AddressDraft,
  validateV127AddressDraftFields,
  type V127AddressDraftFields,
  type V127LegalDraft,
  type V127LegalWorkspaceState,
} from "../../lib/v127-legal-workspace";
import { AZYLGO_RELEASE } from "../../lib/release";
import styles from "./V127LegalWorkspace.module.css";

const c = v127LegalWorkspacePl;
const steps = c.steps;
const statusLabels = c.taskStatus;

function draftStatus(draft: V127LegalDraft | undefined) {
  if (!draft) return c.draftStatus.notStarted;
  if (draft.status === "pending_review") return c.draftStatus.pendingReview;
  if (draft.status === "changes_requested") return c.draftStatus.changesRequested;
  if (draft.status === "reviewed") return c.draftStatus.reviewed;
  return c.draftStatus.saved;
}

export default function V127LegalWorkspace({
  initialState,
  applicantName,
}: {
  initialState: V127LegalWorkspaceState;
  applicantName: string;
}) {
  const [state, setState] = useState(initialState);
  const latest = state.drafts[0];
  const [fields, setFields] = useState<V127AddressDraftFields>(
    latest?.fields ?? defaultV127AddressDraftFields(applicantName),
  );
  const [step, setStep] = useState(latest ? 3 : 0);
  const [studioOpen, setStudioOpen] = useState(Boolean(latest));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);
  const missingFields = validateV127AddressDraftFields(fields);
  const previewText = missingFields.length
    ? v127LegalMessage(c.feedback.missingFields, { fields: missingFields.join(", ") })
    : renderV127AddressDraft(fields);

  function change<K extends keyof V127AddressDraftFields>(key: K, value: V127AddressDraftFields[K]) {
    setFields((current) => ({ ...current, [key]: value }));
    setSaved("");
  }

  function showError(message: string) {
    setError(message);
    window.requestAnimationFrame(() => errorRef.current?.focus());
  }

  async function send(action: string, payload: Record<string, unknown>) {
    setBusy(action);
    setError("");
    setSaved("");
    try {
      const response = await fetch("/api/portal/v127", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await response.json() as V127LegalWorkspaceState & { error?: string };
      if (!response.ok) throw new Error(data.error || c.feedback.saveFailed);
      setState(data);
      if (data.drafts[0]) setFields(data.drafts[0].fields);
      return data;
    } catch (requestError) {
      showError(requestError instanceof Error ? requestError.message : c.feedback.saveFailed);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function saveDraft() {
    const updated = await send("save_address_draft", { draftId: latest?.id ?? "", fields });
    if (updated) {
      setSaved(c.feedback.draftSaved);
      setStep(3);
    }
  }

  async function saveAndSubmitReview() {
    const savedState = await send("save_address_draft", {
      draftId: latest?.id ?? "",
      fields,
    });
    const draft = savedState?.drafts[0];
    if (!draft) return;
    const updated = await send("submit_draft_review", { draftId: draft.id });
    if (updated) setSaved(c.feedback.reviewSubmitted);
  }

  return (
    <section className={styles.shell} aria-labelledby="v127-title" lang={c.locale.htmlLang}>
      <header className={styles.heading}>
        <p className={styles.eyebrow}>{c.plan.eyebrow} · {AZYLGO_RELEASE}</p>
        <h1 id="v127-title">{c.plan.title}</h1>
        <p>{c.plan.boundary}</p>
      </header>

      <article className={styles.primaryTask}>
        <span>{statusLabels[state.primaryTask.status]}</span>
        <h2>{state.primaryTask.title}</h2>
        <p>{state.primaryTask.reason}</p>
        <Link href={state.primaryTask.href}>{state.primaryTask.action}<b aria-hidden="true">→</b></Link>
      </article>

      <details className={styles.taskList}>
        <summary>{c.plan.allSteps}</summary>
        <ol>
          {state.tasks.map((task) => (
            <li key={task.key} data-status={task.status}>
              <span aria-hidden="true" />
              <div><strong>{task.title}</strong><small>{statusLabels[task.status]}</small></div>
            </li>
          ))}
        </ol>
      </details>

      <section className={styles.letterSection} id="legal-letter-studio" aria-labelledby="letter-title">
        <header>
          <div>
            <p className={styles.eyebrow}>{c.letter.eyebrow}</p>
            <h2 id="letter-title">{c.letter.title}</h2>
            <p>{c.letter.legalNotice}</p>
          </div>
          <span className={styles.draftStatus}>{draftStatus(latest)}</span>
        </header>

        <div className={styles.sourceBox}>
          <strong>{c.letter.sourceTitle}</strong>
          <p>{c.letter.sourceNotice}</p>
          <div>
            <a href="https://isap.sejm.gov.pl/isap.nsf/download.xsp/WDU19600300168/U/D19600168Lj.pdf" target="_blank" rel="noreferrer">{c.letter.kpaSource}</a>
            <a href="https://www.gov.pl/web/udsc/doreczenia" target="_blank" rel="noreferrer">{c.letter.deliverySource}</a>
          </div>
        </div>

        {!studioOpen ? (
          <button className={styles.primaryButton} type="button" onClick={() => setStudioOpen(true)}>{c.letter.prepare}<span aria-hidden="true">→</span></button>
        ) : (
          <div className={styles.studio}>
            <nav className={styles.stepper} aria-label={c.letter.stepperAriaLabel}>
              {steps.map((label, index) => <span aria-current={step === index ? "step" : undefined} key={label}>{index + 1}. {label}</span>)}
            </nav>

            {step === 0 && (
              <div className={styles.questionCard}>
                <p className={styles.eyebrow}>{c.form.recipient.eyebrow}</p>
                <h3>{c.form.recipient.title}</h3>
                <p>{c.form.recipient.lead}</p>
                <label><span>{c.form.recipient.name}</span><input autoComplete="organization" maxLength={240} value={fields.recipientName} onChange={(event) => change("recipientName", event.target.value)} /></label>
                <label><span>{c.form.recipient.address}</span><textarea maxLength={500} value={fields.recipientAddress} onChange={(event) => change("recipientAddress", event.target.value)} /></label>
              </div>
            )}

            {step === 1 && (
              <div className={styles.questionCard}>
                <p className={styles.eyebrow}>{c.form.addresses.eyebrow}</p>
                <h3>{c.form.addresses.title}</h3>
                <label><span>{c.form.addresses.applicantName}</span><input autoComplete="name" maxLength={160} value={fields.applicantName} onChange={(event) => change("applicantName", event.target.value)} /></label>
                <label><span>{c.form.addresses.previousAddress}</span><textarea autoComplete="street-address" maxLength={500} value={fields.previousAddress} onChange={(event) => change("previousAddress", event.target.value)} /></label>
                <label><span>{c.form.addresses.newAddress}</span><textarea autoComplete="street-address" maxLength={500} value={fields.newAddress} onChange={(event) => change("newAddress", event.target.value)} /></label>
              </div>
            )}

            {step === 2 && (
              <div className={styles.questionCard}>
                <p className={styles.eyebrow}>{c.form.caseDetails.eyebrow}</p>
                <h3>{c.form.caseDetails.title}</h3>
                <label><span>{c.form.caseDetails.caseNumber}</span><input maxLength={120} value={fields.caseNumber} onChange={(event) => change("caseNumber", event.target.value)} /></label>
                <label><span>{c.form.caseDetails.place}</span><input maxLength={120} value={fields.place} onChange={(event) => change("place", event.target.value)} /></label>
                <label><span>{c.form.caseDetails.documentDate}</span><input type="date" value={fields.documentDate} onChange={(event) => change("documentDate", event.target.value)} /></label>
                <label><span>{c.form.caseDetails.additionalInformation}</span><textarea maxLength={2000} value={fields.additionalInformation} onChange={(event) => change("additionalInformation", event.target.value)} /></label>
              </div>
            )}

            {step === 3 && (
              <div className={styles.previewCard}>
                <div><p className={styles.eyebrow}>{c.form.review.eyebrow}</p><h3>{c.form.review.title}</h3></div>
                <strong className={styles.notSent}>{c.form.review.notSent}</strong>
                <pre>{previewText}</pre>
                {latest?.decisionNote && <p className={styles.reviewNote}><strong>{c.form.review.reviewerNote}</strong> {latest.decisionNote}</p>}
              </div>
            )}

            <div ref={errorRef} tabIndex={-1} className={error ? styles.error : styles.hidden} role="alert">{error}</div>
            <p className={styles.saved} role="status">{saved}</p>

            <div className={styles.actions}>
              {step > 0 && <button className={styles.secondaryButton} type="button" onClick={() => setStep((current) => current - 1)} disabled={Boolean(busy)}>{c.actions.back}</button>}
              {step < 3 && <button className={styles.primaryButton} type="button" onClick={() => setStep((current) => current + 1)} disabled={Boolean(busy)}>{c.actions.next}<span aria-hidden="true">→</span></button>}
              {step === 3 && latest?.status !== "pending_review" && <button className={styles.secondaryButton} type="button" onClick={() => setStep(0)} disabled={Boolean(busy)}>{c.actions.edit}</button>}
              {step === 3 && latest?.status !== "pending_review" && latest?.status !== "reviewed" && <button className={styles.primaryButton} type="button" onClick={saveAndSubmitReview} disabled={Boolean(busy) || missingFields.length > 0}>{busy ? c.actions.saving : c.actions.saveAndReview}</button>}
              {step === 3 && latest?.status === "reviewed" && <Link className={styles.primaryLink} href={`/konto/pisma/${latest.id}`}>{c.actions.openPrint}<span aria-hidden="true">→</span></Link>}
            </div>
            {step === 2 && <button className={styles.saveButton} type="button" onClick={saveDraft} disabled={Boolean(busy)}>{busy ? c.actions.saving : c.actions.saveAndPreview}</button>}
          </div>
        )}

        <p className={styles.deliveryNotice}><strong>{c.deliveryBoundary.label}</strong> {c.deliveryBoundary.text}</p>
      </section>
    </section>
  );
}

"use client";

import Link from "next/link";
import { useRef, useState } from "react";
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

const steps = ["Urząd", "Adresy", "Sprawa", "Podgląd"] as const;

const statusLabels = {
  active: "Teraz",
  available: "Dostępne",
  completed: "Gotowe",
  waiting: "Czeka",
} as const;

function draftStatus(draft: V127LegalDraft | undefined) {
  if (!draft) return "Nie rozpoczęto";
  if (draft.status === "pending_review") return "Czeka na sprawdzenie";
  if (draft.status === "changes_requested") return "Wymaga poprawy";
  if (draft.status === "reviewed") return "Sprawdzone";
  return "Projekt zapisany";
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
    ? `Uzupełnij: ${missingFields.join(", ")}.`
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
      if (!response.ok) throw new Error(data.error || "Nie udało się zapisać zmiany.");
      setState(data);
      if (data.drafts[0]) setFields(data.drafts[0].fields);
      return data;
    } catch (requestError) {
      showError(requestError instanceof Error ? requestError.message : "Nie udało się zapisać zmiany.");
      return null;
    } finally {
      setBusy("");
    }
  }

  async function saveDraft() {
    const updated = await send("save_address_draft", { draftId: latest?.id ?? "", fields });
    if (updated) {
      setSaved("Projekt zapisany. Nie został wysłany do urzędu.");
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
    if (updated) setSaved("Projekt przekazany do sprawdzenia. Nadal nie został wysłany do urzędu.");
  }

  return (
    <section className={styles.shell} aria-labelledby="v127-title">
      <header className={styles.heading}>
        <p className={styles.eyebrow}>Plan działania · {AZYLGO_RELEASE}</p>
        <h1 id="v127-title">Jedna następna rzecz</h1>
        <p>AzylGo porządkuje kroki. Nie rozstrzyga sprawy i nie zastępuje prawnika.</p>
      </header>

      <article className={styles.primaryTask}>
        <span>{statusLabels[state.primaryTask.status]}</span>
        <h2>{state.primaryTask.title}</h2>
        <p>{state.primaryTask.reason}</p>
        <Link href={state.primaryTask.href}>{state.primaryTask.action}<b aria-hidden="true">→</b></Link>
      </article>

      <details className={styles.taskList}>
        <summary>Cały plan krok po kroku</summary>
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
            <p className={styles.eyebrow}>Polskie pismo</p>
            <h2 id="letter-title">Zmiana adresu do korespondencji</h2>
            <p>W toku postępowania trzeba zawiadomić organ o każdej zmianie adresu. Jeżeli tego nie zrobisz, doręczenie na poprzedni adres może mieć skutek prawny.</p>
          </div>
          <span className={styles.draftStatus}>{draftStatus(latest)}</span>
        </header>

        <div className={styles.sourceBox}>
          <strong>Podstawa i aktualność</strong>
          <p>Art. 41 § 1–2 KPA. Sprawdzono 8 sierpnia 2026 r. Organ i adres odbiorcy potwierdź w ostatnim piśmie.</p>
          <div>
            <a href="https://isap.sejm.gov.pl/isap.nsf/download.xsp/WDU19600300168/U/D19600168Lj.pdf" target="_blank" rel="noreferrer">Tekst KPA</a>
            <a href="https://www.gov.pl/web/udsc/doreczenia" target="_blank" rel="noreferrer">Doręczenia — UdSC</a>
          </div>
        </div>

        {!studioOpen ? (
          <button className={styles.primaryButton} type="button" onClick={() => setStudioOpen(true)}>Przygotuj projekt<span aria-hidden="true">→</span></button>
        ) : (
          <div className={styles.studio}>
            <nav className={styles.stepper} aria-label="Etapy przygotowania pisma">
              {steps.map((label, index) => <span aria-current={step === index ? "step" : undefined} key={label}>{index + 1}. {label}</span>)}
            </nav>

            {step === 0 && (
              <div className={styles.questionCard}>
                <p className={styles.eyebrow}>Krok 1 z 4</p>
                <h3>Do którego organu kierujesz pismo?</h3>
                <p>Przepisz nazwę i adres z ostatniego pisma. AzylGo nie wybiera organu automatycznie.</p>
                <label><span>Nazwa organu</span><input autoComplete="organization" maxLength={240} value={fields.recipientName} onChange={(event) => change("recipientName", event.target.value)} /></label>
                <label><span>Adres organu</span><textarea maxLength={500} value={fields.recipientAddress} onChange={(event) => change("recipientAddress", event.target.value)} /></label>
              </div>
            )}

            {step === 1 && (
              <div className={styles.questionCard}>
                <p className={styles.eyebrow}>Krok 2 z 4</p>
                <h3>Jaki adres zmieniasz?</h3>
                <label><span>Imię i nazwisko</span><input autoComplete="name" maxLength={160} value={fields.applicantName} onChange={(event) => change("applicantName", event.target.value)} /></label>
                <label><span>Poprzedni adres</span><textarea autoComplete="street-address" maxLength={500} value={fields.previousAddress} onChange={(event) => change("previousAddress", event.target.value)} /></label>
                <label><span>Nowy adres do korespondencji</span><textarea autoComplete="street-address" maxLength={500} value={fields.newAddress} onChange={(event) => change("newAddress", event.target.value)} /></label>
              </div>
            )}

            {step === 2 && (
              <div className={styles.questionCard}>
                <p className={styles.eyebrow}>Krok 3 z 4</p>
                <h3>Jak oznaczyć sprawę i pismo?</h3>
                <label><span>Sygnatura lub numer sprawy — jeśli znasz</span><input maxLength={120} value={fields.caseNumber} onChange={(event) => change("caseNumber", event.target.value)} /></label>
                <label><span>Miejscowość sporządzenia</span><input maxLength={120} value={fields.place} onChange={(event) => change("place", event.target.value)} /></label>
                <label><span>Data pisma</span><input type="date" value={fields.documentDate} onChange={(event) => change("documentDate", event.target.value)} /></label>
                <label><span>Dodatkowa informacja — opcjonalnie</span><textarea maxLength={2000} value={fields.additionalInformation} onChange={(event) => change("additionalInformation", event.target.value)} /></label>
              </div>
            )}

            {step === 3 && (
              <div className={styles.previewCard}>
                <div><p className={styles.eyebrow}>Krok 4 z 4</p><h3>Sprawdź projekt</h3></div>
                <strong className={styles.notSent}>PROJEKT · NIE WYSŁANO</strong>
                <pre>{previewText}</pre>
                {latest?.decisionNote && <p className={styles.reviewNote}><strong>Uwaga reviewera:</strong> {latest.decisionNote}</p>}
              </div>
            )}

            <div ref={errorRef} tabIndex={-1} className={error ? styles.error : styles.hidden} role="alert">{error}</div>
            <p className={styles.saved} role="status">{saved}</p>

            <div className={styles.actions}>
              {step > 0 && <button className={styles.secondaryButton} type="button" onClick={() => setStep((current) => current - 1)} disabled={Boolean(busy)}>Wstecz</button>}
              {step < 3 && <button className={styles.primaryButton} type="button" onClick={() => setStep((current) => current + 1)} disabled={Boolean(busy)}>Dalej<span aria-hidden="true">→</span></button>}
              {step === 3 && latest?.status !== "pending_review" && <button className={styles.secondaryButton} type="button" onClick={() => setStep(0)} disabled={Boolean(busy)}>Popraw dane</button>}
              {step === 3 && latest?.status !== "pending_review" && latest?.status !== "reviewed" && <button className={styles.primaryButton} type="button" onClick={saveAndSubmitReview} disabled={Boolean(busy) || missingFields.length > 0}>{busy ? "Zapisywanie…" : "Zapisz i przekaż do sprawdzenia"}</button>}
              {step === 3 && latest?.status === "reviewed" && <Link className={styles.primaryLink} href={`/konto/pisma/${latest.id}`}>Otwórz do druku<span aria-hidden="true">→</span></Link>}
            </div>
            {step === 2 && <button className={styles.saveButton} type="button" onClick={saveDraft} disabled={Boolean(busy)}>{busy ? "Zapisywanie…" : "Zapisz i pokaż projekt"}</button>}
          </div>
        )}

        <p className={styles.deliveryNotice}><strong>Ważne:</strong> zapisanie, sprawdzenie, otwarcie ani wydrukowanie projektu nie wysyła go do urzędu.</p>
      </section>
    </section>
  );
}

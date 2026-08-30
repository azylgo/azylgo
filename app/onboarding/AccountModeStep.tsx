"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AZYLGO_LOCALE_META, type AzylGoLocale } from "../../lib/azylgo-locale";
import { supportsAzylGoCapability } from "../../lib/i18n-capabilities";
import type { V118Locale } from "../../lib/v118-locale";
import { accountModeOnboardingMessages } from "../content/account-mode-onboarding-v1";
import {
  accountModeConfiguration,
  type AccountModeChoice,
  type HelpingSubtype,
} from "./account-mode-policy";
import styles from "./onboarding.module.css";

const ACCOUNT_MODE_ENDPOINT = "/api/portal/onboarding";
type Problem = "mode" | "subtype" | "system" | "conflict" | null;
type Phase = "idle" | "saving" | "navigating";

export default function AccountModeStep({
  locale,
  persistenceLocale,
}: {
  locale: AzylGoLocale;
  persistenceLocale: V118Locale;
}) {
  const router = useRouter();
  const copy = accountModeOnboardingMessages(locale);
  const localeMeta = AZYLGO_LOCALE_META[locale];
  const [mode, setMode] = useState<AccountModeChoice | "">("");
  const [helpingSubtype, setHelpingSubtype] = useState<HelpingSubtype | "">("");
  const [problem, setProblem] = useState<Problem>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const submittingRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ownCaseRef = useRef<HTMLInputElement>(null);
  const lawyerRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const busy = phase !== "idle";
  const helpingAvailable = supportsAzylGoCapability("legacyWorkspace", locale);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => headingRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function chooseMode(nextMode: AccountModeChoice) {
    setMode(nextMode);
    if (problem === "mode" || problem === "system" || problem === "conflict") setProblem(null);
  }

  function chooseSubtype(nextSubtype: HelpingSubtype) {
    setHelpingSubtype(nextSubtype);
    if (problem === "subtype" || problem === "system" || problem === "conflict") setProblem(null);
  }

  function focusValidation(nextProblem: "mode" | "subtype") {
    setProblem(nextProblem);
    window.requestAnimationFrame(() => {
      (nextProblem === "mode" ? ownCaseRef.current : lawyerRef.current)?.focus();
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current) return;
    if (!mode) return focusValidation("mode");
    if (mode === "helping" && !helpingAvailable) return focusValidation("mode");
    if (mode === "helping" && !helpingSubtype) return focusValidation("subtype");

    const configuration = accountModeConfiguration(mode, helpingSubtype);
    if (!configuration) return focusValidation(mode === "helping" ? "subtype" : "mode");

    submittingRef.current = true;
    setProblem(null);
    setPhase("saving");
    try {
      const response = await fetch(ACCOUNT_MODE_ENDPOINT, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({
          action: "configure_account",
          role: configuration.role,
          helperKind: configuration.helperKind,
          locale: persistenceLocale,
        }),
      });
      if (response.body) await response.body.cancel();
      if (!response.ok) {
        setProblem(response.status === 409 ? "conflict" : "system");
        setPhase("idle");
        submittingRef.current = false;
        window.requestAnimationFrame(() => errorRef.current?.focus());
        return;
      }

      setPhase("navigating");
      if (configuration.destination === "/onboarding") {
        router.replace("/onboarding");
        router.refresh();
      } else {
        router.replace("/konto");
      }
    } catch {
      setProblem("system");
      setPhase("idle");
      submittingRef.current = false;
      window.requestAnimationFrame(() => errorRef.current?.focus());
    }
  }

  const modeError = problem === "mode";
  const subtypeError = problem === "subtype";
  const requestError = problem === "system" || problem === "conflict";

  return (
    <section className={styles.modeShell} lang={localeMeta.htmlLang} dir={localeMeta.direction} aria-labelledby="account-mode-title">
      <div className={styles.modeIntro}>
        <p className="navigator-eyebrow">{copy.eyebrow}</p>
        <h1 id="account-mode-title" ref={headingRef} tabIndex={-1}>{copy.title}</h1>
      </div>
      <form className={styles.modeCard} onSubmit={(event) => void submit(event)} noValidate aria-busy={busy}>
        <fieldset className={styles.choiceGroup} aria-invalid={modeError} aria-describedby={modeError ? "account-mode-error" : undefined} disabled={busy}>
          <legend>{copy.lead}</legend>
          <div className={styles.modeChoices}>
            <label className={`${styles.modeChoice} ${mode === "own_case" ? styles.selectedChoice : ""}`}>
              <input ref={ownCaseRef} type="radio" name="accountMode" value="own_case" checked={mode === "own_case"} onChange={() => chooseMode("own_case")} />
              <span className={styles.radioMark} aria-hidden="true" />
              <span><strong>{copy.ownTitle}</strong><small>{copy.ownHelp}</small></span>
            </label>
            <label className={`${styles.modeChoice} ${mode === "helping" ? styles.selectedChoice : ""} ${!helpingAvailable ? styles.unavailableChoice : ""}`}>
              <input
                type="radio"
                name="accountMode"
                value="helping"
                checked={mode === "helping"}
                disabled={!helpingAvailable}
                aria-describedby={!helpingAvailable ? "helping-polish-only" : undefined}
                onChange={() => chooseMode("helping")}
              />
              <span className={styles.radioMark} aria-hidden="true" />
              <span>
                <strong>{copy.helpingTitle}</strong>
                <small>{copy.helpingHelp}</small>
                {!helpingAvailable && <small className={styles.availabilityNote} id="helping-polish-only">{copy.helpingPolishOnly}</small>}
              </span>
            </label>
          </div>
          {modeError && <p className={styles.fieldError} id="account-mode-error" role="alert">{copy.requiredMode}</p>}
        </fieldset>

        {mode === "helping" && (
          <fieldset className={styles.choiceGroup} aria-invalid={subtypeError} aria-describedby={subtypeError ? "helping-subtype-error" : undefined} disabled={busy}>
            <legend>{copy.subtypeLegend}</legend>
            <div className={styles.subtypeChoices}>
              {([[
                "lawyer", copy.lawyerTitle,
              ], [
                "representative", copy.representativeTitle,
              ], [
                "helper", copy.helperTitle,
              ]] as const).map(([value, label], index) => (
                <label className={`${styles.modeChoice} ${helpingSubtype === value ? styles.selectedChoice : ""}`} key={value}>
                  <input ref={index === 0 ? lawyerRef : undefined} type="radio" name="helpingSubtype" value={value} checked={helpingSubtype === value} onChange={() => chooseSubtype(value)} />
                  <span className={styles.radioMark} aria-hidden="true" />
                  <strong>{label}</strong>
                </label>
              ))}
            </div>
            {subtypeError && <p className={styles.fieldError} id="helping-subtype-error" role="alert">{copy.requiredSubtype}</p>}
          </fieldset>
        )}

        <p className={styles.accessBoundary}>{copy.boundary}</p>
        {requestError && (
          <div className={styles.requestError} ref={errorRef} role="alert" tabIndex={-1}>
            <p>{problem === "conflict" ? copy.conflict : copy.saveFailed}</p>
            {problem === "conflict" && <button type="button" className={styles.reloadButton} onClick={() => router.refresh()}>{copy.reload}</button>}
          </div>
        )}
        <div className={styles.modeActions}>
          <button className={styles.modeSubmit} type="submit" disabled={busy}>{busy ? copy.saving : copy.submit}</button>
          <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{busy ? copy.saving : ""}</span>
        </div>
      </form>
    </section>
  );
}

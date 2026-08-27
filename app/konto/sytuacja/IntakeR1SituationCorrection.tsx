"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useRef, useState } from "react";
import { intakeR1Messages } from "../../content/intake-r1";
import { intakeR1SituationMessages } from "../../content/intake-r1-situation";
import type {
  IntakeR1Location,
  IntakeR1ProtectionAnswer,
  IntakeR1State,
} from "../../../lib/intake-r1";
import {
  AZYLGO_LOCALE_META,
  type AzylGoLocale,
} from "../../../lib/azylgo-locale";
import styles from "../V118.module.css";
import localStyles from "./situation-correction.module.css";

const ENDPOINT = "/api/portal/intake";

type SaveState = "idle" | "saving" | "error" | "conflict" | "success";
type Baseline = {
  version: number;
  location: IntakeR1Location | null;
  protectionAccepted: IntakeR1ProtectionAnswer | null;
};

function isIntakeState(value: unknown): value is IntakeR1State {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const state = value as Partial<IntakeR1State>;
  return Number.isInteger(state.version)
    && state.status === "documents"
    && Boolean(state.input)
    && (state.input?.location === "liberty" || state.input?.location === "detention")
    && ["yes", "no", "unknown"].includes(state.input?.protectionAccepted ?? "");
}

async function responsePayload(response: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function ChoiceCards({
  name,
  value,
  choices,
  disabled,
  describedBy,
  onChange,
}: {
  name: string;
  value: string | null;
  choices: { value: string; title: string; help?: string }[];
  disabled: boolean;
  describedBy: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className={styles.choiceGrid} aria-describedby={describedBy}>
      {choices.map((choice) => (
        <label
          className={`${styles.choiceCard} ${value === choice.value ? styles.selected : ""}`}
          key={choice.value}
        >
          <input
            checked={value === choice.value}
            disabled={disabled}
            name={name}
            onChange={() => onChange(choice.value)}
            type="radio"
            value={choice.value}
          />
          <span className={styles.choiceMark} aria-hidden="true" />
          <span>
            <strong>{choice.title}</strong>
            {choice.help && <small>{choice.help}</small>}
          </span>
        </label>
      ))}
    </div>
  );
}

export default function IntakeR1SituationCorrection({
  initialLocale,
  initialState,
}: {
  initialLocale: AzylGoLocale;
  initialState: IntakeR1State;
}) {
  const router = useRouter();
  const copy = intakeR1SituationMessages(initialLocale);
  const messages = intakeR1Messages(initialLocale);
  const localeMeta = AZYLGO_LOCALE_META[initialLocale];
  const [version, setVersion] = useState(initialState.version);
  const [baseline, setBaseline] = useState<Baseline>({
    version: initialState.version,
    location: initialState.input.location,
    protectionAccepted: initialState.input.protectionAccepted,
  });
  const [location, setLocation] = useState<IntakeR1Location | null>(
    initialState.input.location,
  );
  const [protectionAccepted, setProtectionAccepted] = useState<
    IntakeR1ProtectionAnswer | null
  >(initialState.input.protectionAccepted);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const mutationId = useRef<string | null>(null);
  const busy = saveState === "saving" || saveState === "success";
  const missing = !location || !protectionAccepted;

  function updateLocation(value: IntakeR1Location) {
    mutationId.current = null;
    setLocation(value);
    setSaveState("idle");
  }

  function updateProcedure(value: IntakeR1ProtectionAnswer) {
    mutationId.current = null;
    setProtectionAccepted(value);
    setSaveState("idle");
  }

  async function loadNewestState() {
    try {
      const response = await fetch(ENDPOINT, {
        cache: "no-store",
        credentials: "same-origin",
      });
      const payload: unknown = await response.json();
      if (!response.ok || !isIntakeState(payload)) return false;
      setVersion(payload.version);
      setBaseline({
        version: payload.version,
        location: payload.input.location,
        protectionAccepted: payload.input.protectionAccepted,
      });
      mutationId.current = null;
      return true;
    } catch {
      return false;
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (missing) {
      setSaveState("error");
      return;
    }
    if (
      location === baseline.location
      && protectionAccepted === baseline.protectionAccepted
      && version === baseline.version
    ) {
      router.push("/konto");
      return;
    }

    const requestId = mutationId.current ?? crypto.randomUUID();
    mutationId.current = requestId;
    setSaveState("saving");
    try {
      const response = await fetch(ENDPOINT, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "correct-situation",
          expectedVersion: version,
          mutationId: requestId,
          location,
          protectionAccepted,
        }),
      });
      const payload = await responsePayload(response);
      if (response.ok && isIntakeState(payload)) {
        setVersion(payload.version);
        setSaveState("success");
        router.replace("/konto");
        router.refresh();
        return;
      }
      if (payload.code === "VERSION_CONFLICT" && await loadNewestState()) {
        setSaveState("conflict");
        return;
      }
      setSaveState("error");
    } catch {
      setSaveState("error");
    }
  }

  const statusMessage = saveState === "saving"
    ? messages.saving
    : saveState === "success"
      ? copy.success
      : saveState === "conflict"
        ? copy.conflict
        : saveState === "error"
          ? missing ? messages.required : messages.saveFailed
          : "";

  return (
    <section
      aria-labelledby="situation-correction-title"
      className={styles.onboardingShell}
      dir={localeMeta.direction}
      lang={localeMeta.htmlLang}
    >
      <div className={styles.onboardingIntro}>
        <p className={styles.eyebrow}>{copy.eyebrow}</p>
        <h1 id="situation-correction-title">{copy.title}</h1>
        <p>{copy.lead}</p>
      </div>

      <form
        aria-busy={busy}
        className={localStyles.form}
        onSubmit={(event) => void save(event)}
      >
        <fieldset className={`${styles.questionCard} ${localStyles.fieldset}`}>
          <legend>{messages.location.title}</legend>
          <p id="correction-location-help">{messages.location.lead}</p>
          <ChoiceCards
            choices={[
              {
                value: "detention",
                title: messages.location.detention,
                help: messages.location.detentionHelp,
              },
              {
                value: "liberty",
                title: messages.location.liberty,
                help: messages.location.libertyHelp,
              },
            ]}
            describedBy="correction-location-help correction-status"
            disabled={busy}
            name="location"
            onChange={(value) => updateLocation(value as IntakeR1Location)}
            value={location}
          />
        </fieldset>

        <fieldset className={`${styles.questionCard} ${localStyles.fieldset}`}>
          <legend>{messages.protection.title}</legend>
          <p id="correction-procedure-help">{messages.protection.lead}</p>
          <ChoiceCards
            choices={[
              { value: "yes", title: messages.protection.yes },
              { value: "no", title: messages.protection.no },
              { value: "unknown", title: messages.protection.unknown },
            ]}
            describedBy="correction-procedure-help correction-status"
            disabled={busy}
            name="protectionAccepted"
            onChange={(value) => updateProcedure(value as IntakeR1ProtectionAnswer)}
            value={protectionAccepted}
          />
        </fieldset>

        <div
          aria-live="polite"
          className={saveState === "error" ? styles.error : localStyles.status}
          id="correction-status"
          role={saveState === "error" || saveState === "conflict" ? "alert" : "status"}
        >
          {statusMessage}
        </div>

        <div className={`${styles.actions} ${localStyles.actions}`}>
          <Link className={styles.secondaryButton} href="/konto">
            {messages.back}
          </Link>
          <button className={styles.primaryButton} disabled={busy} type="submit">
            {saveState === "saving"
              ? messages.saving
              : saveState === "success"
                ? messages.saved
                : copy.save}
          </button>
        </div>
      </form>
    </section>
  );
}

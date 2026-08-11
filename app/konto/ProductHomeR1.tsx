"use client";

import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { productHomeR1Messages } from "../content/product-home-r1";
import {
  AZYLGO_LOCALE_META,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import type { IntakeR1State } from "../../lib/intake-r1";
import IntakeR1 from "./IntakeR1";
import styles from "./ProductHomeR1.module.css";

const INTAKE_ENDPOINT = "/api/portal/intake";

type ProductHomeR1Props = {
  initialLocale: AzylGoLocale;
  documentsView: ReactNode;
};

function isIntakeState(value: unknown): value is IntakeR1State {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<IntakeR1State>;
  return candidate.schemaVersion === 1
    && typeof candidate.version === "number"
    && (candidate.status === "draft" || candidate.status === "documents")
    && typeof candidate.currentStep === "string";
}

async function readPayload(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export default function ProductHomeR1({
  initialLocale,
  documentsView,
}: ProductHomeR1Props) {
  const [snapshot, setSnapshot] = useState<IntakeR1State | null>(null);
  const [view, setView] = useState<"home" | "intake">("home");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const copy = productHomeR1Messages[initialLocale];
  const localeMeta = AZYLGO_LOCALE_META[initialLocale];

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setStatus("loading");
      try {
        const response = await fetch(INTAKE_ENDPOINT, {
          cache: "no-store",
          credentials: "same-origin",
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        const payload = await readPayload(response);
        if (!response.ok || !isIntakeState(payload)) throw new Error("INTAKE_NOT_READY");
        setSnapshot(payload);
        setStatus("ready");
      } catch (error) {
        if (controller.signal.aborted) return;
        setStatus("error");
      }
    }

    void load();
    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => {
    if (view !== "home" || status !== "ready") return;
    window.requestAnimationFrame(() => headingRef.current?.focus());
  }, [status, view]);

  if (view === "intake") {
    const documentsStage = snapshot?.status === "documents";
    return (
      <div
        className={documentsStage ? styles.flowFrame : undefined}
        lang={localeMeta.htmlLang}
        dir={localeMeta.direction}
      >
        {documentsStage && (
          <button
            className={styles.flowBack}
            type="button"
            onClick={() => setView("home")}
          >
            {copy.backHome}
          </button>
        )}
        <IntakeR1
          initialState={snapshot}
          initialLocale={initialLocale}
          documentsView={documentsView}
          onExit={(nextState) => {
            setSnapshot(nextState);
            setStatus("ready");
            setView("home");
          }}
          exitLabel={copy.saveAndHome}
          exitSavingLabel={copy.savingAndHome}
        />
      </div>
    );
  }

  if (status === "loading") {
    return (
      <section
        className={styles.shell}
        lang={localeMeta.htmlLang}
        dir={localeMeta.direction}
        aria-live="polite"
        aria-busy="true"
      >
        <div className={styles.loading}>{copy.loading}</div>
      </section>
    );
  }

  if (status === "error" || !snapshot) {
    return (
      <section
        className={styles.shell}
        lang={localeMeta.htmlLang}
        dir={localeMeta.direction}
      >
        <div className={styles.error} role="alert">
          <p>{copy.loadFailed}</p>
          <button
            className={styles.retryButton}
            type="button"
            onClick={() => setReloadKey((value) => value + 1)}
          >
            {copy.retry}
          </button>
        </div>
      </section>
    );
  }

  const documentsStage = snapshot.status === "documents";

  return (
    <section
      className={styles.shell}
      lang={localeMeta.htmlLang}
      dir={localeMeta.direction}
      aria-labelledby="product-home-r1-title"
    >
      <div className={styles.intro}>
        <p className={styles.eyebrow}>{copy.eyebrow}</p>
        <h1 id="product-home-r1-title" ref={headingRef} tabIndex={-1}>
          {copy.title}
        </h1>
        <p>{copy.lead}</p>
      </div>

      <div className={styles.layout}>
        <section className={styles.knowledge} aria-labelledby="product-home-knowledge-title">
          <span className={styles.knowledgeMark} aria-hidden="true">?</span>
          <div>
            <h2 id="product-home-knowledge-title">{copy.unknownTitle}</h2>
            <p>{copy.unknownLead}</p>
          </div>
        </section>

        <section className={styles.nextAction} aria-labelledby="product-home-next-title">
          <h2 id="product-home-next-title">{copy.nextTitle}</h2>
          <p>{documentsStage ? copy.documentsLead : copy.draftLead}</p>
          <button
            className={styles.actionButton}
            type="button"
            onClick={() => setView("intake")}
          >
            {documentsStage ? copy.addDocuments : copy.continueDraft}
          </button>
        </section>
      </div>
    </section>
  );
}

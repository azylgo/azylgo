"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import type {
  ApplicantDossierSummary,
  CabinetCollection,
  CabinetItem,
  CabinetMeta,
  CabinetVersion,
} from "../contracts/cabinet";
import type { CabinetRouteCopy } from "../i18n/cabinet";
import { cabinetMessages } from "../i18n/cabinet";
import { CabinetApiError, cabinetCommand, cabinetGet } from "./cabinet-api";
import { CabinetEmpty, CabinetFailure, CabinetLoading } from "./CabinetState";
import styles from "./CabinetResourceScreen.module.css";

type LoadedData = CabinetCollection | ApplicantDossierSummary | CabinetItem;

type PrimaryLink = { href: string; label: string };
type ScreenCommand = {
  action: string;
  label: string;
  requireVersion?: boolean;
  payload?: Record<string, unknown>;
  whenStatus?: readonly string[];
};

function collectionItems(data: LoadedData): CabinetItem[] | null {
  if ("items" in data && Array.isArray(data.items)) return data.items;
  return null;
}

function itemTitle(item: CabinetItem, fallback: string) {
  return item.title || item.name || item.label || item.summary || item.kind || item.type || fallback;
}

function displayDate(value: string | undefined, locale: AzylGoLocale) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function versionFrom(data: LoadedData, meta: CabinetMeta, etag: CabinetVersion | null) {
  if (etag) return etag;
  if (meta.version) return meta.version;
  if ("dossier" in data && Number.isInteger(data.dossier.revision)) {
    return `rev-${data.dossier.revision}` as CabinetVersion;
  }
  if ("revision" in data && Number.isInteger(data.revision)) {
    return `rev-${data.revision}` as CabinetVersion;
  }
  return null;
}

export default function CabinetResourceScreen({
  locale,
  endpoint,
  routeCopy,
  primaryLink,
  itemHref,
  command,
}: {
  locale: AzylGoLocale;
  endpoint: string;
  routeCopy: CabinetRouteCopy;
  primaryLink?: PrimaryLink;
  itemHref?: (id: string) => string;
  command?: ScreenCommand;
}) {
  const copy = cabinetMessages(locale);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "ready"; data: LoadedData; meta: CabinetMeta; etag: CabinetVersion | null }
    | { kind: "error"; error: CabinetApiError }
  >({ kind: "loading" });
  const [mutating, setMutating] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    cabinetGet<LoadedData>(endpoint, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) {
          setState({ kind: "ready", data: response.data, meta: response.meta, etag: response.etag });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const safeError = error instanceof CabinetApiError
          ? error
          : new CabinetApiError({ status: 0, code: "REQUEST_FAILED", messageKey: "cabinet.request.failed", retryable: true, requestId: null, currentVersion: null, fieldErrors: [] });
        setState({ kind: "error", error: safeError });
      });
    return () => controller.abort();
  }, [endpoint, attempt]);

  const retry = useCallback(() => {
    setState((current) => current.kind === "ready" ? current : { kind: "loading" });
    setAttempt((value) => value + 1);
  }, []);
  const items = useMemo(() => state.kind === "ready" ? collectionItems(state.data) : null, [state]);
  const commandVisible = state.kind === "ready" && command && (
    !command.whenStatus
      || ("status" in state.data
        && typeof state.data.status === "string"
        && command.whenStatus.includes(state.data.status))
  );

  async function runCommand() {
    if (!command || state.kind !== "ready" || mutating) return;
    const version = versionFrom(state.data, state.meta, state.etag);
    if (command.requireVersion && !version) {
      setState({
        kind: "error",
        error: new CabinetApiError({ status: 409, code: "VERSION_REQUIRED", messageKey: "cabinet.version.required", retryable: true, requestId: state.meta.requestId, currentVersion: null, fieldErrors: [] }),
      });
      return;
    }
    setMutating(true);
    try {
      await cabinetCommand(endpoint, { action: command.action, ...command.payload }, { version });
      retry();
    } catch (error) {
      const safeError = error instanceof CabinetApiError
        ? error
        : new CabinetApiError({ status: 0, code: "REQUEST_FAILED", messageKey: "cabinet.request.failed", retryable: true, requestId: null, currentVersion: null, fieldErrors: [] });
      setState({ kind: "error", error: safeError });
    } finally {
      setMutating(false);
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <div>
          <p className={styles.eyebrow}>{routeCopy.eyebrow}</p>
          <h1>{routeCopy.title}</h1>
          <p className={styles.lead}>{routeCopy.lead}</p>
        </div>
        {primaryLink && <Link className={styles.primary} href={primaryLink.href}>{primaryLink.label}</Link>}
      </header>

      {state.kind === "loading" && <CabinetLoading copy={copy.common} />}
      {state.kind === "error" && <CabinetFailure copy={copy.common} error={state.error} onRetry={retry} />}

      {state.kind === "ready" && items?.length === 0 && (
        <CabinetEmpty title={routeCopy.emptyTitle} body={routeCopy.emptyBody} />
      )}

      {state.kind === "ready" && items && items.length > 0 && (
        <section aria-label={routeCopy.title} className={styles.collection}>
          <p className={styles.count}>{copy.common.itemsCount}: {items.length}</p>
          <ul className={styles.cards}>
            {items.map((item) => {
              const href = itemHref?.(item.id);
              const updated = displayDate(item.updatedAt, locale);
              const due = displayDate(item.dueAt, locale);
              const body = (
                <>
                  <div className={styles.cardHeading}>
                    <h2>{itemTitle(item, copy.common.noTitle)}</h2>
                    {item.status && <span className={styles.status}>{copy.common.status}: {item.status}</span>}
                  </div>
                  {item.description && <p>{item.description}</p>}
                  <dl className={styles.meta}>
                    {updated && <><dt>{copy.common.updated}</dt><dd>{updated}</dd></>}
                    {due && <><dt>{copy.common.due}</dt><dd>{due}</dd></>}
                  </dl>
                  {href && <span className={styles.open}>{copy.common.open}</span>}
                </>
              );
              return <li key={item.id}>{href ? <Link className={styles.card} href={href}>{body}</Link> : <article className={styles.card}>{body}</article>}</li>;
            })}
          </ul>
        </section>
      )}

      {state.kind === "ready" && !items && "dossier" in state.data && (
        <section className={styles.overview} aria-label={routeCopy.title}>
          <div className={styles.statusPanel}>
            <span>{copy.common.status}</span>
            <strong>{state.data.dossier.status}</strong>
            <small>{copy.common.updated}: {displayDate(state.data.dossier.updatedAt, locale) ?? copy.common.unknown}</small>
          </div>
          {Object.keys(state.data.counts).length > 0 && (
            <dl className={styles.countGrid}>
              {Object.entries(state.data.counts).map(([label, value]) => (
                <div key={label}><dt>{label.replaceAll("_", " ")}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          )}
        </section>
      )}

      {state.kind === "ready" && !items && !("dossier" in state.data) && !("items" in state.data) && (
        <article className={styles.detail}>
          <h2>{itemTitle(state.data, copy.common.noTitle)}</h2>
          {state.data.description && <p>{state.data.description}</p>}
          <dl className={styles.meta}>
            {state.data.status && <><dt>{copy.common.status}</dt><dd>{state.data.status}</dd></>}
            {displayDate(state.data.updatedAt, locale) && <><dt>{copy.common.updated}</dt><dd>{displayDate(state.data.updatedAt, locale)}</dd></>}
            {displayDate(state.data.dueAt, locale) && <><dt>{copy.common.due}</dt><dd>{displayDate(state.data.dueAt, locale)}</dd></>}
          </dl>
        </article>
      )}

      {commandVisible && (
        <div className={styles.commandBar}>
          <button type="button" disabled={mutating} aria-busy={mutating} onClick={() => void runCommand()}>
            {command.label}
          </button>
        </div>
      )}
    </div>
  );
}

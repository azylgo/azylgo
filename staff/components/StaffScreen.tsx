"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AZYLGO_LOCALE_META } from "../../lib/azylgo-locale";
import { staffMessages, type StaffMessages, type StaffRouteKey } from "../i18n/staff";
import { CabinetApiError, isStaffBlocked, isStaffEndpointUnavailable, staffError, staffGet } from "../lib/api";
import { hasAnyCapability, staffRoute } from "../lib/navigation";
import {
  buildStaffViewModel,
  staffViewHasData,
  type StaffDisplayField,
  type StaffFieldKey,
} from "../lib/view-model";
import { useStaffApp } from "./StaffAppContext";
import { StaffActions, type StaffEndpointPayload } from "./StaffActions";
import styles from "./StaffScreen.module.css";

type ReadState =
  | { kind: "loading" }
  | { kind: "ready"; records: readonly StaffEndpointPayload[]; requestIds: readonly string[] }
  | { kind: "error"; error: CabinetApiError };

const READ_ONLY_ROUTES = new Set<StaffRouteKey>(["overview", "dossiers", "audit"]);

function fieldLabel(copy: StaffMessages, key: StaffFieldKey) {
  if (key === "status" || key === "updated" || key === "due") return copy.common[key];
  if (key === "itemsCount") return copy.common.itemsCount;
  return copy.fields[key];
}

function formattedValue(field: StaffDisplayField, locale: keyof typeof AZYLGO_LOCALE_META) {
  if (!field.dateTime) return String(field.value);
  const date = new Date(field.dateTime);
  if (Number.isNaN(date.getTime())) return String(field.value);
  return new Intl.DateTimeFormat(AZYLGO_LOCALE_META[locale].htmlLang, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function StatePanel({
  title,
  body,
  role,
  busy,
  reference,
  retryLabel,
  onRetry,
}: {
  title: string;
  body: string;
  role?: "alert" | "status";
  busy?: boolean;
  reference?: string | null;
  retryLabel?: string;
  onRetry?: () => void;
}) {
  return (
    <section className={styles.state} role={role} aria-live={role === "status" ? "polite" : undefined} aria-busy={busy || undefined}>
      <h2>{title}</h2>
      <p>{body}</p>
      {reference && <p className={styles.reference}>{reference}</p>}
      {onRetry && retryLabel && <button type="button" onClick={onRetry}>{retryLabel}</button>}
    </section>
  );
}

function LoadedView({
  routeKey,
  records,
  onChanged,
}: {
  routeKey: StaffRouteKey;
  records: readonly StaffEndpointPayload[];
  onChanged: () => void;
}) {
  const { locale } = useStaffApp();
  const copy = staffMessages(locale);
  const routeCopy = copy.routes[routeKey];
  const payloads = useMemo(() => records.map((record) => record.data), [records]);
  const view = useMemo(() => buildStaffViewModel(routeKey, payloads), [routeKey, payloads]);

  if (!staffViewHasData(view)) {
    return (
      <div className={styles.loaded}>
        <StatePanel title={routeCopy.emptyTitle} body={routeCopy.emptyBody} />
        <StaffActions routeKey={routeKey} records={records} onChanged={onChanged} />
      </div>
    );
  }

  return (
    <div className={styles.loaded}>
      {view.metrics.length > 0 && (
        <dl className={styles.metrics}>
          {view.metrics.map((metric) => (
            <div key={metric.key}>
              <dt>{fieldLabel(copy, metric.key)}</dt>
              <dd><bdi>{formattedValue(metric, locale)}</bdi></dd>
            </div>
          ))}
        </dl>
      )}

      {view.sections.map((section) => (
        <section className={styles.section} key={section.key} aria-labelledby={`staff-section-${section.key}`}>
          <div className={styles.sectionHeading}>
            <h2 id={`staff-section-${section.key}`}>{section.title ? copy.sections[section.title] : routeCopy.title}</h2>
            <span>{copy.common.itemsCount}: {section.items.length}</span>
          </div>
          {section.items.length === 0 ? (
            <p className={styles.sectionEmpty}>{routeCopy.emptyBody}</p>
          ) : (
            <ul className={styles.items}>
              {section.items.map((item) => (
                <li key={item.key}>
                  <article className={styles.item}>
                    <h3><bdi>{item.heading}</bdi></h3>
                    <dl>
                      {item.fields.map((entry, position) => (
                        <div key={`${entry.key}-${position}`} className={entry.key === "status" ? styles.statusField : undefined}>
                          <dt>{fieldLabel(copy, entry.key)}</dt>
                          <dd>
                            {entry.dateTime
                              ? <time dateTime={entry.dateTime}>{formattedValue(entry, locale)}</time>
                              : <bdi>{formattedValue(entry, locale)}</bdi>}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </article>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}

      <StaffActions routeKey={routeKey} records={records} onChanged={onChanged} />
      {READ_ONLY_ROUTES.has(routeKey) && (
        <aside className={styles.readOnly}>
          <h2>{copy.common.readOnlyTitle}</h2>
          <p>{copy.common.readOnlyBody}</p>
        </aside>
      )}
    </div>
  );
}

export function StaffScreen({ routeKey }: { routeKey: StaffRouteKey }) {
  const route = staffRoute(routeKey);
  const { locale, session, retrySession } = useStaffApp();
  const copy = staffMessages(locale);
  const routeCopy = copy.routes[routeKey];
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReadState>({ kind: "loading" });

  const allowed = session.kind === "ready" && hasAnyCapability(session.capabilities, route.anyCapability);

  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    setState((current) => current.kind === "ready" ? current : { kind: "loading" });
    Promise.all(route.endpoints.map((endpoint) => staffGet<unknown>(endpoint, controller.signal)))
      .then((responses) => {
        if (!controller.signal.aborted) {
          setState({
            kind: "ready",
            records: responses.map((response, index) => ({
              endpoint: route.endpoints[index],
              data: response.data,
            })),
            requestIds: responses.map((response) => response.meta.requestId),
          });
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ kind: "error", error: staffError(error) });
      });
    return () => controller.abort();
  }, [allowed, attempt, route.endpoints]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <p className={styles.eyebrow}>{routeCopy.eyebrow}</p>
        <h1>{routeCopy.title}</h1>
        <p className={styles.lead}>{routeCopy.lead}</p>
      </header>

      {session.kind === "loading" && (
        <StatePanel title={copy.shell.identityLoading} body={copy.shell.identityLoadingBody} role="status" busy />
      )}
      {session.kind === "error" && (
        <StatePanel
          title={isStaffBlocked(session.error) ? copy.shell.identityBlocked : copy.shell.identityError}
          body={isStaffBlocked(session.error) ? copy.shell.identityBlockedBody : copy.shell.identityErrorBody}
          role="alert"
          reference={session.error.requestId ? `${copy.common.requestReference}: ${session.error.requestId}` : null}
          retryLabel={session.error.retryable ? copy.common.retry : undefined}
          onRetry={session.error.retryable ? retrySession : undefined}
        />
      )}
      {session.kind === "ready" && !allowed && (
        <StatePanel title={copy.common.blockedTitle} body={copy.common.blockedBody} role="alert" />
      )}
      {allowed && state.kind === "loading" && (
        <StatePanel title={copy.common.loading} body={copy.common.loadingDetail} role="status" busy />
      )}
      {allowed && state.kind === "error" && (
        <StatePanel
          title={isStaffEndpointUnavailable(state.error) ? copy.common.unavailableTitle : isStaffBlocked(state.error) ? copy.common.blockedTitle : copy.common.errorTitle}
          body={isStaffEndpointUnavailable(state.error) ? copy.common.unavailableBody : isStaffBlocked(state.error) ? copy.common.blockedBody : copy.common.errorBody}
          role="alert"
          reference={state.error.requestId ? `${copy.common.requestReference}: ${state.error.requestId}` : null}
          retryLabel={state.error.retryable ? copy.common.retry : undefined}
          onRetry={state.error.retryable ? retry : undefined}
        />
      )}
      {allowed && state.kind === "ready" && (
        <LoadedView routeKey={routeKey} records={state.records} onChanged={retry} />
      )}
    </div>
  );
}

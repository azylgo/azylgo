"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { AzylGoLocale } from "../../../lib/azylgo-locale";
import type { CabinetCollection, CabinetItem, CabinetMeta, CabinetVersion } from "../../../shared/contracts/cabinet";
import { cabinetMessages } from "../../../shared/i18n/cabinet";
import { CabinetApiError, cabinetCommand, cabinetGet } from "../../../shared/ui/cabinet-api";
import { CabinetEmpty, CabinetFailure, CabinetLoading } from "../../../shared/ui/CabinetState";
import styles from "./DocumentStudioScreen.module.css";

type PageItem = CabinetItem & {
  assetId?: string;
  sourcePageNumber?: number;
  pageNumber?: number;
  pageVersionId?: string | null;
  rotation?: number;
  latestVersion?: { id?: string; version?: number } | null;
};

type StudioSession = CabinetItem & {
  status?: string;
  expectedFileCount?: number;
  assetCount?: number;
  pageCount?: number;
  processing?: {
    total?: number;
    active?: number;
    completed?: number;
    blocked?: number;
    requiredTotal?: number;
    requiredActive?: number;
    requiredCompleted?: number;
    requiredBlocked?: number;
  };
};

type AssemblySuggestion = CabinetItem & {
  assistance?: {
    state?: "processing" | "ready" | "partial" | "manual_required";
    total?: number;
    ready?: number;
    pending?: number;
    blocked?: number;
  };
  groups?: Array<{
    id?: string;
    title?: string | null;
    classificationKey?: string;
    assisted?: boolean;
    pages?: Array<{ pageId?: string; pageVersionId?: string }>;
  }>;
};

type DraftGroup = {
  id: string;
  title: string;
  classificationKey: string;
  pages: PageItem[];
};

type DraftLayout = {
  groups: DraftGroup[];
  pageSignature: string;
  sourceRevision: number;
  touched: boolean;
};

function safeError(error: unknown) {
  return error instanceof CabinetApiError
    ? error
    : new CabinetApiError({ status: 0, code: "REQUEST_FAILED", messageKey: "cabinet.request.failed", retryable: true, requestId: null, currentVersion: null, fieldErrors: [] });
}

function pageSignature(pages: readonly PageItem[]) {
  return pages.map((page) => page.id).sort().join("\u0000");
}

function replaceNumber(template: string, number: number) {
  return template.replace("{number}", String(number));
}

function newestVersion(...versions: Array<CabinetVersion | null | undefined>): CabinetVersion | null {
  let newest = -1;
  for (const version of versions) {
    const numeric = version ? Number(version.slice(4)) : Number.NaN;
    if (Number.isSafeInteger(numeric) && numeric >= 0) newest = Math.max(newest, numeric);
  }
  return newest >= 0 ? `rev-${newest}` : null;
}

function buildLayout(
  pages: PageItem[],
  suggestion: AssemblySuggestion | null,
  documentFallback: string,
): DraftLayout {
  const pageById = new Map(pages.map((page) => [page.id, page]));
  const assisted = suggestion?.assistance?.state === "ready"
    || suggestion?.assistance?.state === "partial";
  const groups: DraftGroup[] = [];
  const assigned = new Set<string>();
  if (assisted) {
    for (const proposed of suggestion?.groups ?? []) {
      const groupPages = (proposed.pages ?? [])
        .map((page) => page.pageId ? pageById.get(page.pageId) : undefined)
        .filter((page): page is PageItem => Boolean(page) && !assigned.has(page!.id));
      if (!groupPages.length) continue;
      groupPages.forEach((page) => assigned.add(page.id));
      groups.push({
        id: proposed.id ?? crypto.randomUUID(),
        title: proposed.title?.trim() || replaceNumber(documentFallback, groups.length + 1),
        classificationKey: proposed.classificationKey ?? "unknown",
        pages: groupPages,
      });
    }
  }
  const unassigned = pages.filter((page) => !assigned.has(page.id));
  if (!groups.length) {
    groups.push(...pages.map((page, index) => ({
      id: crypto.randomUUID(),
      title: replaceNumber(documentFallback, index + 1),
      classificationKey: "unknown",
      pages: [page],
    })));
  } else if (unassigned.length) {
    groups.push(...unassigned.map((page, index) => ({
      id: crypto.randomUUID(),
      title: replaceNumber(documentFallback, groups.length + index + 1),
      classificationKey: "unknown",
      pages: [page],
    })));
  }
  return {
    groups,
    pageSignature: pageSignature(pages),
    sourceRevision: Number(suggestion?.revision ?? 0),
    touched: false,
  };
}

function refreshLayoutPages(layout: DraftLayout, pages: PageItem[]) {
  const pageById = new Map(pages.map((page) => [page.id, page]));
  return {
    ...layout,
    groups: layout.groups.map((group) => ({
      ...group,
      pages: group.pages.map((page) => pageById.get(page.id) ?? page),
    })),
  };
}

export default function DocumentStudioScreen({ locale, sessionId }: { locale: AzylGoLocale; sessionId: string }) {
  const router = useRouter();
  const copy = cabinetMessages(locale);
  const routeCopy = copy.applicantRoutes.studio;
  const endpoint = `/api/v2/me/dossier/pages?uploadSessionId=${encodeURIComponent(sessionId)}`;
  const sessionEndpoint = `/api/v2/me/dossier/upload-sessions/${encodeURIComponent(sessionId)}`;
  const assemblyEndpoint = `/api/v2/me/dossier/assembly-suggestions?uploadSessionId=${encodeURIComponent(sessionId)}`;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<
    | { kind: "loading" }
    | {
        kind: "ready";
        pages: PageItem[];
        assembly: AssemblySuggestion | null;
        meta: CabinetMeta;
        version: CabinetVersion | null;
        pending: boolean;
        blocked: boolean;
      }
    | { kind: "error"; error: CabinetApiError }
  >({ kind: "loading" });
  const [layout, setLayout] = useState<DraftLayout | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setState((current) => current.kind === "ready" ? current : { kind: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    Promise.all([
      cabinetGet<CabinetCollection<PageItem>>(endpoint, controller.signal),
      cabinetGet<StudioSession>(sessionEndpoint, controller.signal),
      cabinetGet<CabinetCollection<AssemblySuggestion>>(assemblyEndpoint, controller.signal),
    ])
      .then(([pagesResponse, sessionResponse, assemblyResponse]) => {
        if (controller.signal.aborted) return;
        const processing = sessionResponse.data.processing;
        const total = Number(processing?.requiredTotal ?? processing?.total ?? 0);
        const active = Number(processing?.requiredActive ?? processing?.active ?? 0);
        const completed = Number(processing?.requiredCompleted ?? processing?.completed ?? 0);
        const blocked = Number(processing?.requiredBlocked ?? processing?.blocked ?? 0) > 0;
        const pending = !blocked && (total < 1 || active > 0 || completed < total);
        const pages = pagesResponse.data.items;
        const assembly = assemblyResponse.data.items[0] ?? null;
        setState({
          kind: "ready",
          pages,
          assembly,
          meta: pagesResponse.meta,
          version: newestVersion(
            pagesResponse.etag,
            pagesResponse.meta.version,
            sessionResponse.etag,
            sessionResponse.meta.version,
            assemblyResponse.etag,
            assemblyResponse.meta.version,
          ),
          pending,
          blocked,
        });
        if (pages.length) {
          setLayout((current) => {
            const signature = pageSignature(pages);
            const suggestionRevision = Number(assembly?.revision ?? 0);
            if (!current || current.pageSignature !== signature) {
              return buildLayout(pages, assembly, copy.assembly.documentFallback);
            }
            if (!current.touched && current.sourceRevision !== suggestionRevision) {
              return buildLayout(pages, assembly, copy.assembly.documentFallback);
            }
            return refreshLayoutPages(current, pages);
          });
        }
        const suggestionPending = assembly?.assistance?.state === "processing";
        if (pending || suggestionPending) {
          timer = setTimeout(() => setAttempt((value) => value + 1), 1_500);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setState({ kind: "error", error: safeError(error) });
      });
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [assemblyEndpoint, copy.assembly.documentFallback, endpoint, sessionEndpoint, attempt]);

  function updateGroups(change: (groups: DraftGroup[]) => DraftGroup[]) {
    setLayout((current) => current ? { ...current, groups: change(current.groups), touched: true } : current);
  }

  function move(groupIndex: number, pageIndex: number, direction: -1 | 1) {
    updateGroups((groups) => groups.map((group, index) => {
      if (index !== groupIndex) return group;
      const target = pageIndex + direction;
      if (target < 0 || target >= group.pages.length) return group;
      const pages = [...group.pages];
      [pages[pageIndex], pages[target]] = [pages[target]!, pages[pageIndex]!];
      return { ...group, pages };
    }));
  }

  function splitGroup(groupIndex: number, pageIndex: number) {
    if (pageIndex < 1) return;
    updateGroups((groups) => {
      const group = groups[groupIndex];
      if (!group) return groups;
      const before = group.pages.slice(0, pageIndex);
      const after = group.pages.slice(pageIndex);
      if (!before.length || !after.length) return groups;
      const next = [...groups];
      next.splice(groupIndex, 1,
        { ...group, pages: before },
        {
          id: crypto.randomUUID(),
          title: replaceNumber(copy.assembly.documentFallback, groupIndex + 2),
          classificationKey: "unknown",
          pages: after,
        },
      );
      return next;
    });
  }

  function mergeWithPrevious(groupIndex: number) {
    if (groupIndex < 1) return;
    updateGroups((groups) => {
      const previous = groups[groupIndex - 1];
      const current = groups[groupIndex];
      if (!previous || !current) return groups;
      const next = [...groups];
      next.splice(groupIndex - 1, 2, {
        ...previous,
        classificationKey: "unknown",
        pages: [...previous.pages, ...current.pages],
      });
      return next;
    });
  }

  async function mutate(endpointValue: string, payload: Record<string, unknown>, after: () => void = load) {
    if (state.kind !== "ready" || busy) return;
    if (!state.version) {
      setState({ kind: "error", error: new CabinetApiError({ status: 409, code: "VERSION_REQUIRED", messageKey: "cabinet.version.required", retryable: true, requestId: state.meta.requestId, currentVersion: null, fieldErrors: [] }) });
      return;
    }
    setBusy(true);
    try {
      await cabinetCommand(endpointValue, { action: "transform", ...payload }, { version: state.version });
      after();
    } catch (error) {
      setState({ kind: "error", error: safeError(error) });
    } finally {
      setBusy(false);
    }
  }

  async function confirmDocuments() {
    if (state.kind !== "ready" || busy || !layout || !state.assembly || !state.version) return;
    const groups = layout.groups.map((group) => ({
      title: group.title.trim(),
      classificationKey: group.classificationKey,
      pageVersionIds: group.pages.map((page) => page.pageVersionId ?? page.latestVersion?.id ?? null),
    }));
    if (groups.some((group) => !group.title || group.pageVersionIds.some((id) => !id))) return;
    setBusy(true);
    try {
      const response = await cabinetCommand<{
        documents?: Array<{ id?: string }>;
      }>(`/api/v2/me/dossier/assembly-suggestions/${encodeURIComponent(state.assembly.id)}`, {
        action: "accept",
        groups,
      }, { version: state.version });
      const documentId = response.data.documents?.[0]?.id;
      if (!documentId || !/^[A-Za-z0-9_-]{8,180}$/.test(documentId)) {
        throw new CabinetApiError({ status: 502, code: "INVALID_RESPONSE", messageKey: "cabinet.response.invalid", retryable: true, requestId: response.meta.requestId, currentVersion: null, fieldErrors: [] });
      }
      router.push(`/konto/dokumenty/${encodeURIComponent(documentId)}`);
    } catch (error) {
      setState({ kind: "error", error: safeError(error) });
    } finally {
      setBusy(false);
    }
  }

  const assistanceCopy = state.kind === "ready"
    ? state.assembly?.assistance?.state === "ready"
      ? copy.assembly.ready
      : state.assembly?.assistance?.state === "partial"
        ? copy.assembly.partial
        : state.assembly?.assistance?.state === "processing"
          ? copy.assembly.processing
          : copy.assembly.manual
    : copy.assembly.processing;
  const pageCount = layout?.groups.reduce((total, group) => total + group.pages.length, 0) ?? 0;
  const confirmDisabled = state.kind !== "ready"
    || busy
    || state.pending
    || state.blocked
    || !state.assembly
    || state.assembly.status !== "open"
    || !layout
    || pageCount !== state.pages.length
    || layout.groups.some((group) => !group.title.trim()
      || group.pages.length < 1
      || group.pages.some((page) => !(page.pageVersionId ?? page.latestVersion?.id)));

  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <p>{routeCopy.eyebrow}</p>
        <h1>{routeCopy.title}</h1>
        <div>{routeCopy.lead}</div>
      </header>

      {state.kind === "loading" && <CabinetLoading copy={copy.common} />}
      {state.kind === "error" && <CabinetFailure copy={copy.common} error={state.error} onRetry={load} />}
      {state.kind === "ready" && state.pages.length === 0 && state.pending && <CabinetLoading copy={copy.common} />}
      {state.kind === "ready" && state.pages.length === 0 && state.blocked && (
        <CabinetFailure
          copy={copy.common}
          error={new CabinetApiError({ status: 503, code: "PROCESSING_REQUIRES_REVIEW", messageKey: "cabinet.request.failed", retryable: true, requestId: state.meta.requestId, currentVersion: state.version, fieldErrors: [] })}
          onRetry={load}
        />
      )}
      {state.kind === "ready" && state.pages.length === 0 && !state.pending && !state.blocked && <CabinetEmpty title={routeCopy.emptyTitle} body={routeCopy.emptyBody} />}

      {state.kind === "ready" && state.pages.length > 0 && state.pending && (
        <p className={styles.processing} role="status" aria-live="polite">{copy.common.loading}: {copy.common.loadingDetail}</p>
      )}

      {state.kind === "ready" && state.pages.length > 0 && !state.pending && (
        <>
          <p className={styles.processing} role="status" aria-live="polite">{assistanceCopy}</p>
          <aside className={styles.privacyNotice}>{copy.assembly.privacy}</aside>
        </>
      )}

      {state.kind === "ready" && state.pages.length > 0 && layout && (
        <div className={styles.documentGroups}>
          {layout.groups.map((group, groupIndex) => (
            <section className={styles.documentGroup} key={group.id}>
              <div className={styles.groupHeader}>
                <label>
                  <span>{copy.assembly.documentTitle}</span>
                  <input
                    value={group.title}
                    maxLength={300}
                    disabled={busy || state.pending}
                    onChange={(event) => updateGroups((groups) => groups.map((item, index) => (
                      index === groupIndex ? { ...item, title: event.target.value } : item
                    )))}
                  />
                </label>
                {groupIndex > 0 && (
                  <button className={styles.boundaryAction} type="button" disabled={busy || state.pending} onClick={() => mergeWithPrevious(groupIndex)}>
                    {copy.assembly.keepWithPrevious}
                  </button>
                )}
              </div>
              <ol className={styles.pages} aria-label={group.title}>
                {group.pages.map((page, pageIndex) => (
                  <li key={page.id}>
                    {pageIndex > 0 && (
                      <button className={styles.boundaryAction} type="button" disabled={busy || state.pending} onClick={() => splitGroup(groupIndex, pageIndex)}>
                        {copy.assembly.startNewDocument}
                      </button>
                    )}
                    <figure className={styles.sheet}>
                      {/* Protected previews deliberately bypass shared image optimization and caching. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/api/v2/me/dossier/pages/${encodeURIComponent(page.id)}/preview?v=${page.latestVersion?.version ?? 1}`}
                        alt={replaceNumber(copy.assembly.pagePreview, pageIndex + 1)}
                        loading="lazy"
                        decoding="async"
                      />
                      <figcaption>{pageIndex + 1}</figcaption>
                    </figure>
                    <div className={styles.pageActions}>
                      <button type="button" disabled={busy || state.pending || pageIndex === 0} aria-label={copy.actions.moveEarlier} onClick={() => move(groupIndex, pageIndex, -1)}>{copy.actions.moveEarlier}</button>
                      <button type="button" disabled={busy || state.pending || pageIndex === group.pages.length - 1} aria-label={copy.actions.moveLater} onClick={() => move(groupIndex, pageIndex, 1)}>{copy.actions.moveLater}</button>
                      <button
                        type="button"
                        disabled={busy || state.pending || !(page.pageVersionId ?? page.latestVersion?.id)}
                        aria-label={copy.actions.rotate}
                        onClick={() => void mutate("/api/v2/me/dossier/pages", {
                          operation: "rotate",
                          pageId: page.id,
                          pageVersionId: page.pageVersionId ?? page.latestVersion?.id,
                          degrees: 90,
                        })}
                      >{copy.actions.rotate}</button>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}

      {state.kind === "ready" && state.pages.length > 0 && (
        <div className={styles.actionBar}>
          <button type="button" disabled={confirmDisabled} onClick={() => void confirmDocuments()}>
            {busy
              ? copy.assembly.confirmingDocuments
              : copy.assembly.confirmDocuments.replace("{count}", String(layout?.groups.length ?? 0))}
          </button>
        </div>
      )}
    </div>
  );
}

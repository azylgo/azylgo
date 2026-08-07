"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { v118BundlesPl } from "../content/v118-bundles-pl";
import type { V118ProfileDocument } from "../../db/v118";
import type { V118DocumentBundle } from "../../db/v118-bundles";
import styles from "./V118Bundles.module.css";

const c = v118BundlesPl;

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export default function V118DocumentBundles({
  profileId,
  documents,
  onChanged,
}: {
  profileId: string;
  documents: V118ProfileDocument[];
  onChanged?: () => void | Promise<void>;
}) {
  const [bundles, setBundles] = useState<V118DocumentBundle[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);

  const bundledDocumentIds = useMemo(
    () => new Set(bundles.flatMap((bundle) => bundle.items.map((item) => item.documentId))),
    [bundles],
  );
  const available = documents.filter((document) => !bundledDocumentIds.has(document.id));

  function showError(message: string) {
    setError(message);
    window.requestAnimationFrame(() => errorRef.current?.focus());
  }

  async function action(actionName: string, payload: Record<string, unknown>) {
    setBusy(actionName);
    setError("");
    try {
      const response = await fetch("/api/portal/v118/bundles", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: actionName, ...payload }),
      });
      const data = await response.json() as V118DocumentBundle[] & { error?: string };
      if (!response.ok || !Array.isArray(data)) throw new Error((data as { error?: string }).error || c.error);
      setBundles(data);
      setLoaded(true);
      return data;
    } catch (requestError) {
      showError(requestError instanceof Error ? requestError.message : c.error);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function notifyParent() {
    try {
      await onChanged?.();
    } catch {
      // Bundle state is saved; the parent can be refreshed again manually.
    }
  }

  async function load() {
    await action("list", { profileId });
  }

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    fetch("/api/portal/v118/bundles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "list", profileId }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json() as V118DocumentBundle[] & { error?: string };
        if (!response.ok || !Array.isArray(data)) {
          throw new Error((data as { error?: string }).error || c.error);
        }
        return data;
      })
      .then((data) => {
        if (!active) return;
        setBundles(data);
        setLoaded(true);
      })
      .catch((requestError: unknown) => {
        if (!active || (requestError instanceof DOMException && requestError.name === "AbortError")) return;
        setError(requestError instanceof Error ? requestError.message : c.error);
        window.requestAnimationFrame(() => errorRef.current?.focus());
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [profileId]);

  function toggle(documentId: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(documentId)) next.delete(documentId);
      else if (next.size < 100) next.add(documentId);
      return next;
    });
  }

  async function create() {
    if (selected.size < 2) return;
    const result = await action("create", { profileId, documentIds: [...selected], title });
    if (result) {
      setSelected(new Set());
      setTitle("");
      await notifyParent();
    }
  }

  async function move(bundle: V118DocumentBundle, index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= bundle.items.length) return;
    const ids = bundle.items.map((item) => item.documentId);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    const result = await action("reorder", { bundleId: bundle.id, documentIds: ids });
    if (result) await notifyParent();
  }

  async function dissolve(bundleId: string) {
    if (!window.confirm(c.dissolveQuestion)) return;
    const result = await action("dissolve", { bundleId });
    if (result) await notifyParent();
  }

  return (
    <section className={styles.section} aria-labelledby="v118-bundles-title">
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>{c.eyebrow}</p>
          <h3 id="v118-bundles-title">{c.title}</h3>
          <p>{c.lead}</p>
        </div>
        {!loaded && <button className={styles.secondary} type="button" onClick={load} disabled={Boolean(busy)}>{busy ? c.loading : c.load}</button>}
      </header>

      {error && <div ref={errorRef} tabIndex={-1} className={styles.error} role="alert">{error}</div>}

      {available.length >= 2 && (
        <div className={styles.creator}>
          <h4>{c.selectTitle}</h4>
          <p>{c.selectHint}</p>
          <div className={styles.choiceList}>
            {available.map((document) => (
              <label className={styles.choice} key={document.id}>
                <input type="checkbox" checked={selected.has(document.id)} onChange={() => toggle(document.id)} />
                <span>
                  <strong>{document.detectedTitle || document.originalFilename}</strong>
                  <small>{formatBytes(document.sizeBytes)} · {document.analysisStatus.replaceAll("_", " ")}</small>
                </span>
              </label>
            ))}
          </div>
          <label className={styles.field}>
            <span>{c.titleLabel}</span>
            <input maxLength={180} value={title} placeholder={c.titlePlaceholder} onChange={(event) => setTitle(event.target.value)} />
          </label>
          <div className={styles.creatorFooter}>
            <span>{c.selected.replace("{count}", String(selected.size))}</span>
            <button className={styles.primary} type="button" disabled={selected.size < 2 || Boolean(busy)} onClick={create}>{busy === "create" ? c.creating : c.create}</button>
          </div>
        </div>
      )}

      {loaded && available.length < 2 && documents.length > 1 && bundles.length > 0 && <p className={styles.empty}>{c.noAvailable}</p>}
      {loaded && bundles.length === 0 && <p className={styles.empty}>{c.empty}</p>}

      {bundles.length > 0 && (
        <div className={styles.bundleList}>
          {bundles.map((bundle) => (
            <article className={styles.bundle} key={bundle.id}>
              <div className={styles.bundleHeader}>
                <h4>{bundle.title}</h4>
                <span className={styles.status}>{c.status[bundle.status]}</span>
              </div>
              <ol className={styles.pages}>
                {bundle.items.map((item, index) => (
                  <li className={styles.page} key={item.itemId}>
                    <span className={styles.pageNumber}>{index + 1}</span>
                    <span>
                      <strong>{item.detectedTitle || item.filename}</strong>
                      <small>{c.page.replace("{position}", String(index + 1))} · {formatBytes(item.sizeBytes)}</small>
                    </span>
                    <span className={styles.pageActions}>
                      <button className={styles.iconButton} type="button" aria-label={c.moveUp} title={c.moveUp} disabled={index === 0 || Boolean(busy)} onClick={() => move(bundle, index, -1)}>↑</button>
                      <button className={styles.iconButton} type="button" aria-label={c.moveDown} title={c.moveDown} disabled={index === bundle.items.length - 1 || Boolean(busy)} onClick={() => move(bundle, index, 1)}>↓</button>
                    </span>
                  </li>
                ))}
              </ol>
              <button className={styles.danger} type="button" onClick={() => dissolve(bundle.id)} disabled={Boolean(busy)}>{c.dissolve}</button>
            </article>
          ))}
        </div>
      )}
      <p className={styles.privacy}>{c.privacy}</p>
    </section>
  );
}

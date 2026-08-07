"use client";

import { useEffect, useRef, useState } from "react";
import { v118SubjectsPl } from "../content/v118-subjects-pl";
import type { V118ProfileDocument } from "../../db/v118";
import type { V118DocumentSubject, V118DocumentSubjectType } from "../../db/v118-subjects";
import styles from "./V118Subjects.module.css";

const c = v118SubjectsPl;

type Draft = { subjectType: V118DocumentSubjectType; subjectName: string };

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export default function V118DocumentSubjects({
  profileId,
  documents,
  onChanged,
}: {
  profileId: string;
  documents: V118ProfileDocument[];
  onChanged?: () => void | Promise<void>;
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState("");
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);

  function showError(message: string) {
    setError(message);
    window.requestAnimationFrame(() => errorRef.current?.focus());
  }

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/portal/v118/subjects", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "list", profileId }),
        });
        const data = await response.json() as V118DocumentSubject[] & { error?: string };
        if (!response.ok || !Array.isArray(data)) throw new Error((data as { error?: string }).error || c.error);
        if (!active) return;
        const next: Record<string, Draft> = {};
        for (const document of documents) next[document.id] = { subjectType: "unknown", subjectName: "" };
        for (const item of data) next[item.documentId] = { subjectType: item.subjectType, subjectName: item.subjectName };
        setDrafts(next);
      } catch (requestError) {
        if (active) showError(requestError instanceof Error ? requestError.message : c.error);
      }
    }
    void load();
    return () => { active = false; };
  }, [documents, profileId]);

  function update(documentId: string, patch: Partial<Draft>) {
    setDrafts((current) => ({
      ...current,
      [documentId]: { subjectType: "unknown", subjectName: "", ...current[documentId], ...patch },
    }));
    setSaved("");
    setError("");
  }

  async function save(documentId: string) {
    const draft = drafts[documentId] ?? { subjectType: "unknown", subjectName: "" };
    const needsName = draft.subjectType === "family_member" || draft.subjectType === "other_person";
    if (needsName && draft.subjectName.trim().length < 2) {
      showError(c.nameRequired);
      return;
    }
    setBusy(documentId);
    setError("");
    setSaved("");
    try {
      const response = await fetch("/api/portal/v118/subjects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "set", documentId, ...draft }),
      });
      const data = await response.json() as V118DocumentSubject[] & { error?: string };
      if (!response.ok || !Array.isArray(data)) throw new Error((data as { error?: string }).error || c.error);
      const savedItem = data.find((item) => item.documentId === documentId);
      if (savedItem) {
        setDrafts((current) => ({
          ...current,
          [documentId]: { subjectType: savedItem.subjectType, subjectName: savedItem.subjectName },
        }));
      }
      setSaved(documentId);
      try {
        await onChanged?.();
      } catch {
        // The subject was saved; the parent can be refreshed again manually.
      }
    } catch (requestError) {
      showError(requestError instanceof Error ? requestError.message : c.error);
    } finally {
      setBusy("");
    }
  }

  return (
    <section className={styles.section} aria-labelledby="v118-subjects-title">
      <p className={styles.eyebrow}>{c.eyebrow}</p>
      <h3 id="v118-subjects-title">{c.title}</h3>
      <p>{c.lead}</p>
      {error && <div ref={errorRef} tabIndex={-1} className={styles.error} role="alert">{error}</div>}
      <div className={styles.list}>
        {documents.map((document) => {
          const draft = drafts[document.id] ?? { subjectType: "unknown" as const, subjectName: "" };
          const needsName = draft.subjectType === "family_member" || draft.subjectType === "other_person";
          return (
            <article className={styles.card} key={document.id}>
              <div className={styles.document}>
                <strong>{document.detectedTitle || document.originalFilename}</strong>
                <small>{formatBytes(document.sizeBytes)} · {document.analysisStatus.replaceAll("_", " ")}</small>
              </div>
              <div className={styles.fields}>
                <label className={styles.field}>
                  <span>{c.subjectLabel}</span>
                  <select value={draft.subjectType} onChange={(event) => update(document.id, { subjectType: event.target.value as V118DocumentSubjectType, subjectName: event.target.value === "profile_owner" || event.target.value === "unknown" ? "" : draft.subjectName })}>
                    {Object.entries(c.options).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                  </select>
                </label>
                {needsName && (
                  <label className={styles.field}>
                    <span>{c.nameLabel}</span>
                    <input required minLength={2} maxLength={140} value={draft.subjectName} placeholder={c.namePlaceholder} onChange={(event) => update(document.id, { subjectName: event.target.value })} />
                  </label>
                )}
              </div>
              <div className={styles.footer}>
                <span className={styles.status} aria-live="polite">{saved === document.id ? c.saved : ""}</span>
                <button className={styles.save} type="button" disabled={Boolean(busy)} onClick={() => save(document.id)}>{busy === document.id ? c.saving : c.save}</button>
              </div>
            </article>
          );
        })}
      </div>
      <p className={styles.privacy}>{c.privacy}</p>
    </section>
  );
}

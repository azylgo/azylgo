"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { v118Pl } from "../content/v118-pl";
import type { V118ReviewItem } from "../../db/v118";
import styles from "./V118Review.module.css";

const c = v118Pl.review;

function formatDate(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

export default function V118ReviewQueue({ initialItems }: { initialItems: V118ReviewItem[] }) {
  const [items, setItems] = useState(initialItems);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLDivElement>(null);

  async function decide(reviewId: string, decision: "confirmed" | "rejected") {
    setBusy(reviewId);
    setError("");
    try {
      const response = await fetch("/api/portal/v118/review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reviewId, decision, note: notes[reviewId] ?? "" }),
      });
      const data = await response.json() as V118ReviewItem[] & { error?: string };
      if (!response.ok || !Array.isArray(data)) throw new Error((data as { error?: string }).error || "Nie udało się zapisać decyzji.");
      setItems(data);
      setNotes((current) => {
        const next = { ...current };
        delete next[reviewId];
        return next;
      });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Nie udało się zapisać decyzji.");
      window.requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      setBusy("");
    }
  }

  return (
    <section className={styles.shell}>
      <Link className={styles.back} href="/konto">← Wróć do panelu</Link>
      <header className={styles.heading}>
        <p className={styles.eyebrow}>{c.eyebrow}</p>
        <h1>{c.title}</h1>
        <p>{c.lead}</p>
      </header>
      {error && <div ref={errorRef} tabIndex={-1} className={styles.error} role="alert">{error}</div>}
      {items.length === 0 ? <p className={styles.empty}>{c.empty}</p> : (
        <div className={styles.list}>
          {items.map((item) => (
            <article className={styles.card} key={item.id}>
              <div className={styles.cardHeader}>
                <div><span className={styles.level}>{c.levels[item.reviewLevel]}</span><span className={styles.kind}>{item.kind.replaceAll("_", " ")}</span></div>
                <time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
              </div>
              <h2>{item.profileName}</h2>
              <small>{item.sourceKey}</small>
              <details>
                <summary>Materiał do sprawdzenia</summary>
                <pre>{JSON.stringify(item.payload, null, 2)}</pre>
              </details>
              <label className={styles.field}>
                <span>{c.note}</span>
                <textarea
                  maxLength={1000}
                  value={notes[item.id] ?? ""}
                  placeholder={c.notePlaceholder}
                  onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))}
                />
              </label>
              <div className={styles.actions}>
                <button className={styles.reject} type="button" onClick={() => decide(item.id, "rejected")} disabled={Boolean(busy)}>{busy === item.id ? c.saving : c.reject}</button>
                <button className={styles.confirm} type="button" onClick={() => decide(item.id, "confirmed")} disabled={Boolean(busy)}>{busy === item.id ? c.saving : c.confirm}</button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

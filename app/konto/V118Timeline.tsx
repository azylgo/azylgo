import type { V118WorkspaceState } from "../../db/v118";
import styles from "./V118Timeline.module.css";

type TimelineItem = {
  key: string;
  date: string;
  title: string;
  detail: string;
  source: string;
};

function dateOnly(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function formatDate(value: string) {
  const parsed = new Date(value.length === 10 ? `${value}T12:00:00.000Z` : value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat("pl-PL", { dateStyle: "long" }).format(parsed);
}

function observationLabel(key: string) {
  if (key === "protection.intent_date_reported") return "Zgłoszono próbę złożenia wniosku o ochronę";
  if (key === "detention.latest_order_date_reported") return "Podana data ostatniego postanowienia o detencji";
  return key.replaceAll("_", " ").replaceAll(".", " · ");
}

function buildTimeline(state: V118WorkspaceState): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const observation of state.observations) {
    const date = dateOnly(observation.value);
    if (!date || !["protection.intent_date_reported", "detention.latest_order_date_reported"].includes(observation.key)) continue;
    items.push({
      key: `observation-${observation.id}`,
      date,
      title: observationLabel(observation.key),
      detail: observation.verificationStatus === "confirmed" ? "Informacja została potwierdzona." : "Data podana przez osobę; wymaga sprawdzenia w dokumencie.",
      source: `${observation.sourceType} · ${observation.confidence}`,
    });
  }
  for (const document of state.documents) {
    if (document.documentDate) {
      items.push({
        key: `document-date-${document.id}`,
        date: document.documentDate,
        title: document.detectedTitle || document.originalFilename,
        detail: "Data odczytana z dokumentu. Nie jest automatycznie datą doręczenia ani początkiem terminu.",
        source: document.analysisStatus === "needs_review" ? "OCR/AI · wymaga sprawdzenia" : "dokument",
      });
    }
    items.push({
      key: `document-upload-${document.id}`,
      date: document.createdAt,
      title: "Dodano dokument do AzylGo",
      detail: document.originalFilename,
      source: "zdarzenie systemowe",
    });
  }
  for (const proceeding of state.proceedings) {
    items.push({
      key: `candidate-${proceeding.id}`,
      date: proceeding.updatedAt,
      title: `Zaktualizowano roboczą mapę: ${proceeding.kind.replaceAll("_", " ")}`,
      detail: `${proceeding.stage.replaceAll("_", " ")} · ${proceeding.status}`,
      source: `${proceeding.reviewLevel} · ${proceeding.confidence}`,
    });
  }
  return items.sort((left, right) => right.date.localeCompare(left.date));
}

export default function V118Timeline({ state }: { state: V118WorkspaceState }) {
  const items = buildTimeline(state);
  return (
    <section className={styles.section} aria-labelledby="v118-timeline-title">
      <header className={styles.header}>
        <p className={styles.eyebrow}>HISTORIA SYTUACJI</p>
        <h2 id="v118-timeline-title">Jedna oś czasu, kilka postępowań.</h2>
        <p>Data dokumentu, data doręczenia i data działania to różne zdarzenia. Pokazujemy tylko to, co ma widoczne źródło.</p>
      </header>
      {items.length === 0 ? <p className={styles.empty}>Oś czasu powstanie po dodaniu dokumentów albo uzupełnieniu dat, które znasz.</p> : (
        <ol className={styles.list}>
          {items.slice(0, 40).map((item) => (
            <li className={styles.item} key={item.key}>
              <span className={styles.dot} aria-hidden="true" />
              <div className={styles.body}>
                <time dateTime={item.date}>{formatDate(item.date)}</time>
                <strong>{item.title}</strong>
                <span>{item.detail}</span>
                <small>{item.source}</small>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

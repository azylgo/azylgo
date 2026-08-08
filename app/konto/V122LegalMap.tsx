import Link from "next/link";
import { v122LegalCorePl } from "../content/v122-legal-core-pl";
import type { V122LegalCoreState, V122LegalTrackStatus } from "../../lib/v122-legal-core";
import styles from "./V122LegalCore.module.css";

const c = v122LegalCorePl;

function statusClass(status: V122LegalTrackStatus) {
  if (status === "identified") return styles.identified;
  if (status === "needs_information") return styles.needsInformation;
  return styles.notIdentified;
}

function label(key: string) {
  return c.map.facts[key] ?? key.replaceAll("_", " ").replaceAll(".", " · ");
}

export default function V122LegalMap({
  state,
  showPrimaryAction = true,
}: {
  state: V122LegalCoreState;
  showPrimaryAction?: boolean;
}) {
  const primary = c.actions[state.map.primaryActionKey];
  return (
    <section className={styles.mapShell} id="legal-map" aria-labelledby="legal-map-title">
      <header className={styles.mapHeader}>
        <p className={styles.eyebrow}>{c.map.eyebrow}</p>
        <h2 id="legal-map-title">{c.map.title}</h2>
        <p>{c.map.lead}</p>
        <div className={styles.disclaimer}>
          <strong aria-hidden="true">?</strong>
          <span>{c.map.disclaimer}</span>
        </div>
      </header>

      {showPrimaryAction && (
        <article className={styles.primaryAction}>
          <p>{c.map.review.replace("{level}", state.map.reviewLevel)}</p>
          <h3>{primary.title}</h3>
          <p>{primary.text}</p>
          <Link href={primary.href}>{primary.action}<span aria-hidden="true"> →</span></Link>
        </article>
      )}

      <div className={styles.trackGrid}>
        {state.map.tracks.map((track) => {
          const copy = c.map.tracks[track.key];
          return (
            <article className={`${styles.trackCard} ${statusClass(track.status)}`} key={track.key}>
              <div className={styles.trackTop}>
                <span>{c.map.status[track.status]}</span>
                <small>{track.reviewLevel}</small>
              </div>
              <h3>{copy.title}</h3>
              <p>{copy.text}</p>
              <strong>{c.map.stages[track.stage] ?? track.stage.replaceAll("_", " ")}</strong>
              <div>
                <h4>{c.map.knownTitle}</h4>
                {track.knownKeys.length ? (
                  <ul>{track.knownKeys.map((key) => <li key={key}>{label(key)}</li>)}</ul>
                ) : <p>{c.map.noKnown}</p>}
              </div>
              <div>
                <h4>{c.map.missingTitle}</h4>
                {track.missingKeys.length ? (
                  <ul>{track.missingKeys.map((key) => <li key={key}>{label(key)}</li>)}</ul>
                ) : <p>{c.map.noMissing}</p>}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

"use client";

import { ChangeEvent, useMemo, useState } from "react";
import { getTravelCopy, travelCopy, travelLocales, type TravelLocale } from "../content/travel-plan";
import styles from "./travel.module.css";

type Segment = {
  from: string | null;
  to: string | null;
  departure: string | null;
  arrival: string | null;
  train: string | null;
  carrier: string | null;
  platform: string | null;
  track: string | null;
};

type Plan = { segments: Segment[] };

function mapsUrl(station: string, locale: TravelLocale) {
  const hl = getTravelCopy(locale).htmlLang;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${station}, Polska`)}&hl=${encodeURIComponent(hl)}`;
}

function boardUrl(station: string) {
  return `https://portalpasazera.pl/KatalogStacji?stacja=${encodeURIComponent(station)}`;
}

function valueOrFallback(value: string | null, fallback: string) {
  return value?.trim() || fallback;
}

export default function TravelPage() {
  const [locale, setLocale] = useState<TravelLocale>("pl");
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [plan, setPlan] = useState<Plan | null>(null);
  const c = useMemo(() => travelCopy[locale], [locale]);

  async function analyze(file: File) {
    setStatus("loading");
    setPlan(null);
    const form = new FormData();
    form.set("file", file);
    try {
      const response = await fetch("/api/travel-plan", { method: "POST", body: form, credentials: "same-origin" });
      if (!response.ok) throw new Error("analysis_failed");
      const data = (await response.json()) as Plan;
      if (!data.segments?.length) throw new Error("empty_plan");
      setPlan(data);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }

  function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) void analyze(file);
    event.target.value = "";
  }

  return (
    <main className={styles.page} lang={c.htmlLang} dir={c.direction}>
      <header className={styles.header}>
        <a className={styles.brand} href="/" aria-label="AzylGo">
          <img src="/azylgo-logo.svg" alt="AzylGo" />
        </a>
        <label className={styles.languageLabel}>
          <span className={styles.srOnly}>Language</span>
          <select value={locale} onChange={(event) => setLocale(event.target.value as TravelLocale)} className={styles.languageSelect}>
            {travelLocales.map((code) => <option key={code} value={code}>{travelCopy[code].label}</option>)}
          </select>
        </label>
      </header>

      <section className={styles.hero}>
        <p className={styles.eyebrow}>AzylGo · Travel</p>
        <h1>{c.title}</h1>
        <p>{c.subtitle}</p>
      </section>

      {status !== "ready" && (
        <section className={styles.uploadCard}>
          <label className={styles.uploadButton}>
            <span>{status === "loading" ? c.analyzing : c.upload}</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              disabled={status === "loading"}
              onChange={onFile}
              className={styles.fileInput}
            />
          </label>
          <p className={styles.hint}>{c.uploadHint}</p>
          {status === "loading" && <div className={styles.progress} aria-hidden="true"><span /></div>}
          {status === "error" && <p className={styles.error}>{c.error}</p>}
        </section>
      )}

      {status === "ready" && plan && (
        <section className={styles.plan}>
          <div className={styles.planHeading}>
            <div>
              <p className={styles.eyebrow}>{c.route}</p>
              <h2>{valueOrFallback(plan.segments[0]?.from, "—")} → {valueOrFallback(plan.segments.at(-1)?.to ?? null, "—")}</h2>
            </div>
            <label className={styles.secondaryUpload}>
              {c.again}
              <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={onFile} className={styles.fileInput} />
            </label>
          </div>

          <div className={styles.timeline}>
            {plan.segments.map((segment, index) => {
              const station = segment.from || segment.to;
              return (
                <article className={styles.segment} key={`${segment.from}-${segment.to}-${index}`}>
                  <div className={styles.step}>{index + 1}</div>
                  <div className={styles.segmentBody}>
                    <div className={styles.routeLine}>
                      <strong>{valueOrFallback(segment.from, "—")}</strong>
                      <span aria-hidden="true">→</span>
                      <strong>{valueOrFallback(segment.to, "—")}</strong>
                    </div>
                    <div className={styles.facts}>
                      <div><span>⏱</span><b>{valueOrFallback(segment.departure, c.notFound)}</b></div>
                      {segment.arrival && <div><span>✓</span><b>{segment.arrival}</b></div>}
                      <div><span>🚆</span><b>{valueOrFallback([segment.carrier, segment.train].filter(Boolean).join(" ") || null, c.notFound)}</b></div>
                      <div><span>P</span><b>{segment.platform ? `Peron ${segment.platform}` : c.notFound}</b></div>
                      <div><span>T</span><b>{segment.track ? `Tor ${segment.track}` : c.notFound}</b></div>
                    </div>

                    {station && (
                      <div className={styles.actions}>
                        <a className={styles.primaryAction} href={mapsUrl(station, locale)} target="_blank" rel="noreferrer">{c.map}</a>
                        <a className={styles.secondaryAction} href={mapsUrl(station, locale)} target="_blank" rel="noreferrer">{c.verify}</a>
                        <a className={styles.secondaryAction} href={boardUrl(station)} target="_blank" rel="noreferrer">{c.board}</a>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          <section className={styles.helpSection}>
            <p>{c.helpIntro}</p>
            <div className={styles.polishCard} lang="pl" dir="ltr">
              <p className={styles.polishLabel}>POKAŻ TO KOMUŚ NA DWORCU</p>
              <h3>Proszę o pomoc. Szukam tego pociągu:</h3>
              <dl>
                <div><dt>Pociąg</dt><dd>{valueOrFallback([plan.segments[0]?.carrier, plan.segments[0]?.train].filter(Boolean).join(" ") || null, "proszę sprawdzić na bilecie")}</dd></div>
                <div><dt>Kierunek</dt><dd>{valueOrFallback(plan.segments.at(-1)?.to ?? null, "proszę sprawdzić na bilecie")}</dd></div>
                <div><dt>Odjazd</dt><dd>{valueOrFallback(plan.segments[0]?.departure ?? null, "proszę sprawdzić na bilecie")}</dd></div>
                <div><dt>Stacja</dt><dd>{valueOrFallback(plan.segments[0]?.from ?? null, "proszę sprawdzić na bilecie")}</dd></div>
                {(plan.segments[0]?.platform || plan.segments[0]?.track) && <div><dt>Peron / tor</dt><dd>{[plan.segments[0]?.platform ? `peron ${plan.segments[0].platform}` : null, plan.segments[0]?.track ? `tor ${plan.segments[0].track}` : null].filter(Boolean).join(", ")}</dd></div>}
              </dl>
              {!plan.segments[0]?.platform && !plan.segments[0]?.track && <p className={styles.polishNotice}>Peron i tor: proszę sprawdzić na tablicy odjazdów.</p>}
              <p className={styles.polishRequest}>Proszę pokazać mi, dokąd mam iść.</p>
            </div>
          </section>
        </section>
      )}

      <footer className={styles.footer}>AzylGo nie jest przewoźnikiem. Peron i tor mogą się zmienić — przed odjazdem sprawdź tablicę na stacji lub Portal Pasażera.</footer>
    </main>
  );
}

"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import SaveCaseResult from "../../components/SaveCaseResult";
import { getMessages } from "../../content";

type LetterType = "status" | "copies" | "loss" | "explanation";
type Authority = "udsc" | "board" | "border" | "other";

type Form = {
  letterType: LetterType;
  authority: Authority;
  fullName: string;
  birthDate: string;
  nationality: string;
  caseNumber: string;
  address: string;
  contact: string;
  place: string;
  date: string;
  authorityName: string;
  authorityAddress: string;
  details: string;
};

const messages = getMessages("pl");
const c = messages.letter;
const officialAuthorities = {
  udsc: {
    name: "Szef Urzędu do Spraw Cudzoziemców",
    address: "ul. Taborowa 33\n02-699 Warszawa",
  },
  board: {
    name: "Rada do Spraw Uchodźców",
    address: "Al. Ujazdowskie 1/3\n00-583 Warszawa",
  },
};

const subjects: Record<LetterType, string> = {
  status: "Prośba o informację o stanie sprawy",
  copies: "Prośba o dostęp do akt i przekazanie kopii dokumentów",
  loss: "Zgłoszenie utraty dokumentu i prośba o instrukcję",
  explanation: "Prośba o pisemną informację o dalszych czynnościach",
};

function formatDate(value: string) {
  if (!value) return "";
  const [year, month, day] = value.split("-");
  return `${day}.${month}.${year}`;
}

function letterBody(form: Form) {
  const caseReference = form.caseNumber
    ? `Sprawa / numer TZTC: ${form.caseNumber}.`
    : "Nie znam numeru sprawy; proszę o jej identyfikację na podstawie podanych danych.";

  if (form.letterType === "status") {
    return `Zwracam się z uprzejmą prośbą o przekazanie informacji o aktualnym stanie mojej sprawy, wykonanych czynnościach oraz o tym, czy organ oczekuje ode mnie dodatkowych dokumentów lub wyjaśnień. ${caseReference}`;
  }
  if (form.letterType === "copies") {
    return `Zwracam się z uprzejmą prośbą o informację, w jaki sposób mogę zapoznać się z aktami sprawy, oraz o przekazanie kopii wskazanych niżej dokumentów, o ile jest to możliwe. ${caseReference}`;
  }
  if (form.letterType === "loss") {
    return `Niniejszym informuję o utracie dokumentu opisanego poniżej. Proszę o przekazanie pisemnej instrukcji dotyczącej dalszego postępowania, wymaganych załączników oraz sposobu uzyskania dokumentu zastępczego lub nowego dokumentu. ${caseReference}`;
  }
  return `Zwracam się z uprzejmą prośbą o pisemną informację, jakie dalsze czynności powinienem(-am) wykonać, jakie dokumenty złożyć oraz gdzie i w jakim terminie należy to zrobić. ${caseReference}`;
}

export default function GeneralLetterPage() {
  const searchParams = useSearchParams();
  const requestedType = searchParams.get("type");
  const initialType: LetterType = ["status", "copies", "loss", "explanation"].includes(requestedType || "")
    ? (requestedType as LetterType)
    : "status";
  const [form, setForm] = useState<Form>({
    letterType: initialType,
    authority: "udsc",
    fullName: "",
    birthDate: "",
    nationality: "",
    caseNumber: "",
    address: "",
    contact: "",
    place: "",
    date: new Date().toISOString().slice(0, 10),
    authorityName: "",
    authorityAddress: "",
    details: "",
  });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  const set = <Key extends keyof Form>(key: Key, value: Form[Key]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setReady(false);
    setError("");
  };

  const customAuthority = form.authority === "border" || form.authority === "other";
  const recipient = customAuthority
    ? { name: form.authorityName, address: form.authorityAddress }
    : officialAuthorities[form.authority as keyof typeof officialAuthorities];

  function createLetter() {
    const required = [form.fullName, form.birthDate, form.nationality, form.address, form.place, form.date, form.details];
    if (customAuthority) required.push(form.authorityName, form.authorityAddress);
    if (required.some((value) => !value.trim())) {
      setError(c.required);
      return;
    }
    setError("");
    setReady(true);
    window.setTimeout(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }), 0);
  }

  return (
    <main className="case-page letter-case-page">
      <header className="navigator-header case-header no-print">
        <Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link>
        <div className="navigator-header-meta"><span>{messages.common.version}</span><span className="language-static">PL</span></div>
      </header>

      <div className="case-layout no-print">
        <aside className="case-side">
          <Link href="/pomoc" className="navigator-home-link"><span aria-hidden="true">←</span> {messages.common.practicalHelp}</Link>
          <div className="navigator-privacy case-privacy"><span aria-hidden="true">✓</span><div><strong>{messages.common.privacyTitle}</strong><p>{c.privacy}</p></div></div>
          <div className="decision-sources letter-side-sources">
            <a href="https://www.gov.pl/web/udsc/biuro-podawcze" target="_blank" rel="noreferrer">Biuro podawcze UdSC ↗</a>
            <a href="https://www.gov.pl/web/rada-ds-uchodzcow/dane-kontaktowe" target="_blank" rel="noreferrer">Kontakt Rady ↗</a>
          </div>
        </aside>

        <section className="case-card">
          <p className="navigator-eyebrow">{c.eyebrow}</p>
          <h1>{c.title}</h1>
          <p className="case-lead">{c.lead}</p>
          <div className="case-alert"><strong>Uwaga:</strong> {c.warning}</div>
          <h2 className="letter-form-heading">{c.formTitle}</h2>
          <div className="case-form-grid two">
            <label className="case-field"><span>{c.letterType} *</span><select value={form.letterType} onChange={(event) => set("letterType", event.target.value as LetterType)}>{Object.entries(c.types).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
            <label className="case-field"><span>{c.authority} *</span><select value={form.authority} onChange={(event) => set("authority", event.target.value as Authority)}>{Object.entries(c.authorities).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
            {customAuthority && <><label className="case-field"><span>{c.authorityName} *</span><input value={form.authorityName} onChange={(event) => set("authorityName", event.target.value)} /></label><label className="case-field"><span>{c.authorityAddress} *</span><textarea value={form.authorityAddress} onChange={(event) => set("authorityAddress", event.target.value)} placeholder="ulica, kod pocztowy, miejscowość" /></label></>}
            <label className="case-field"><span>{c.fullName} *</span><input autoComplete="name" value={form.fullName} onChange={(event) => set("fullName", event.target.value)} /></label>
            <label className="case-field"><span>{c.birthDate} *</span><input type="date" value={form.birthDate} onChange={(event) => set("birthDate", event.target.value)} /></label>
            <label className="case-field"><span>{c.nationality} *</span><input value={form.nationality} onChange={(event) => set("nationality", event.target.value)} /></label>
            <label className="case-field"><span>{c.caseNumber}</span><input value={form.caseNumber} onChange={(event) => set("caseNumber", event.target.value)} /></label>
            <label className="case-field"><span>{c.address} *</span><textarea autoComplete="street-address" value={form.address} onChange={(event) => set("address", event.target.value)} /></label>
            <label className="case-field"><span>{c.contact}</span><input value={form.contact} onChange={(event) => set("contact", event.target.value)} /></label>
            <label className="case-field"><span>{c.place} *</span><input value={form.place} onChange={(event) => set("place", event.target.value)} /></label>
            <label className="case-field"><span>{c.date} *</span><input type="date" value={form.date} onChange={(event) => set("date", event.target.value)} /></label>
          </div>
          <label className="case-field letter-details"><span>{c.details} *</span><textarea value={form.details} onChange={(event) => set("details", event.target.value)} placeholder={c.detailsPlaceholder} /></label>
          {error && <p className="case-error">{error}</p>}
          <button type="button" className="case-primary" onClick={createLetter}>{c.create}<span>→</span></button>
          {ready && <div className="case-audience-note letter-ready"><span>✓</span><p><strong>{c.ready}</strong><br />{c.readyLead}</p></div>}
        </section>
      </div>

      {ready && (
        <div className="generated-documents letter-documents">
          <article className="official-letter">
            <div className="letter-sender">
              <strong>{form.fullName}</strong>
              <span>data urodzenia: {formatDate(form.birthDate)}</span>
              <span>obywatelstwo: {form.nationality}</span>
              <span className="preserve-lines">{form.address}</span>
              {form.contact && <span>{form.contact}</span>}
              {form.caseNumber && <span>nr sprawy / TZTC: {form.caseNumber}</span>}
            </div>
            <p className="letter-place-date">{form.place}, {formatDate(form.date)}</p>
            <div className="letter-recipient"><strong>{recipient.name}</strong><span className="preserve-lines">{recipient.address}</span></div>
            <h2>{subjects[form.letterType]}</h2>
            <p>{letterBody(form)}</p>
            <p className="preserve-lines">{form.details}</p>
            <p>Proszę o skierowanie odpowiedzi na wskazany wyżej aktualny adres do korespondencji.</p>
            <div className="letter-signature"><span>podpis</span><strong>{form.fullName}</strong></div>
          </article>
          <article className="sending-instruction compact-instruction">
            <h2>{c.sendingTitle}</h2>
            <ol>{c.checklist.map((item) => <li key={item}>{item}</li>)}</ol>
            <p className="document-warning">{c.warning}</p>
            <div className="decision-sources"><a href="https://www.gov.pl/web/udsc/biuro-podawcze" target="_blank" rel="noreferrer">Aktualny adres UdSC ↗</a><a href="https://www.gov.pl/web/rada-ds-uchodzcow/dane-kontaktowe" target="_blank" rel="noreferrer">Aktualny adres Rady ↗</a></div>
            <SaveCaseResult moduleType="correspondence" title={subjects[form.letterType]} summary={`${subjects[form.letterType]}. Adresat: ${recipient.name}. ${form.details}`} result={{ form, subject: subjects[form.letterType], recipient }} />
            <button type="button" className="case-primary no-print" onClick={() => window.print()}>{messages.common.print}</button>
          </article>
        </div>
      )}
    </main>
  );
}

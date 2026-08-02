"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import SaveCaseResult from "../../components/SaveCaseResult";

type Step = "start" | "situation" | "risk" | "result";

type Form = {
  place: string;
  caseNumber: string;
  courtOrder: "yes" | "no" | "unknown" | "";
  removal: "yes" | "no" | "unknown" | "";
  removalDate: string;
  lawyer: "yes" | "no" | "";
  health: "yes" | "no" | "";
  emergency: "yes" | "no" | "";
  documents: "yes" | "no" | "unknown" | "";
  note: string;
};

const empty: Form = { place: "", caseNumber: "", courtOrder: "", removal: "", removalDate: "", lawyer: "", health: "", emergency: "", documents: "", note: "" };

export default function DetentionPage() {
  const [step, setStep] = useState<Step>("start");
  const [form, setForm] = useState<Form>(empty);
  const [error, setError] = useState("");
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setError("");
  };
  const choose = (key: keyof Form, value: string) => <button type="button" className={form[key] === value ? "selected" : ""} onClick={() => set(key, value as never)}><span>{value === "yes" ? "Tak" : value === "no" ? "Nie" : "Nie wiem"}</span><span aria-hidden="true">{form[key] === value ? "✓" : "→"}</span></button>;

  const alerts = useMemo(() => [
    form.emergency === "yes" && "Natychmiast powiedz funkcjonariuszowi lub personelowi, że potrzebujesz pomocy medycznej. W razie bezpośredniego zagrożenia życia dzwoń pod 112.",
    form.removal === "yes" && "Data deportacji lub przekazania jest najwyższym priorytetem. Przekaż ją prawnikowi jeszcze dziś razem ze wszystkimi dokumentami.",
    form.health === "yes" && "Poproś o odnotowanie objawów, badanie i kopię dokumentacji medycznej. Prawnik powinien sprawdzić, czy stan zdrowia pozwala na dalszą detencję.",
    form.documents !== "yes" && "Poproś o kopie: postanowienia sądu, decyzji powrotowej, dokumentów sprawy i każdego pisma z datą doręczenia.",
    form.lawyer === "no" && "Skontaktuj się dziś z organizacją lub prawnikiem. Nie czekaj na kompletną dokumentację.",
  ].filter(Boolean) as string[], [form]);

  const nextSituation = () => {
    if (!form.place.trim() || !form.courtOrder || !form.removal || !form.lawyer) return setError("Uzupełnij miejsce pobytu i zaznacz wszystkie odpowiedzi.");
    setError(""); setStep("risk");
  };
  const nextRisk = () => {
    if (!form.health || !form.emergency || !form.documents) return setError("Zaznacz wszystkie odpowiedzi.");
    setError(""); setStep("result");
  };
  const highestPriority = form.emergency === "yes" ? "Pomoc medyczna teraz" : form.removal === "yes" ? "Deportacja / przekazanie" : "Dokumenty i kontakt z prawnikiem";
  const resultSummary = `Najwyższy priorytet: ${highestPriority}. Miejsce: ${form.place}. Działania: ${alerts.join(" · ")}${form.note ? ` · Notatka: ${form.note}` : ""}`;

  return <main className="case-page decision-case-page">
    <header className="navigator-header case-header no-print"><Link href="/" className="navigator-brand" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link><div className="navigator-header-meta"><span>AzylGo v1.11 · Detencja</span></div></header>
    <div className="case-layout no-print"><aside className="case-side"><Link href="/navigator?issue=detention" className="navigator-home-link"><span>←</span> Navigator</Link><div className="navigator-privacy case-privacy"><span>✓</span><div><strong>Dane nie opuszczają tej strony</strong><p>Nie zapisujemy ani nie wysyłamy odpowiedzi. Znikną po odświeżeniu lub zamknięciu strony.</p></div></div><a className="case-source" href="https://www.gov.pl/web/udsc/prawa-i-obowiazki--wnioskodawca" target="_blank" rel="noreferrer">Informacje UdSC o detencji ↗</a></aside>
      <section className="case-card">
        {step === "start" && <div className="case-start"><p className="navigator-eyebrow">PILNY MODUŁ</p><h1>Jestem w detencji.</h1><p className="case-lead">Ustalimy najpilniejsze ryzyka, dokumenty i następne kroki dla prawnika. Ten moduł nie zastępuje pomocy medycznej ani prawnej.</p><div className="case-alert"><strong>Jeżeli istnieje ryzyko samouszkodzenia, zagrożenie życia lub silny kryzys:</strong> powiedz o tym natychmiast funkcjonariuszowi lub personelowi. Poproś, aby zgłoszenie zostało odnotowane.</div><div className="case-output-list"><h2>Co powstanie</h2><div><span>01</span><p>Lista pilnych działań na dziś</p></div><div><span>02</span><p>Pakiet informacji dla prawnika lub organizacji</p></div><div><span>03</span><p>Lista dokumentów, o które trzeba poprosić</p></div></div><button className="case-primary" onClick={() => setStep("situation")}>Zacznij <span>→</span></button></div>}
        {step === "situation" && <div className="case-form-screen"><button className="navigator-back" onClick={() => setStep("start")}>← Wstecz</button><p className="navigator-eyebrow">01</p><h1>Gdzie i w jakiej sytuacji jesteś?</h1><p className="case-lead">Nie zgaduj dat ani dokumentów. Jeżeli czegoś nie wiesz, zaznacz „Nie wiem”.</p><div className="case-form-grid"><label className="case-field"><span>Strzeżony ośrodek / areszt / miejscowość <b>*</b></span><input value={form.place} onChange={(e) => set("place", e.target.value)} /></label><label className="case-field"><span>Numer sprawy lub TZTC (jeżeli masz)</span><input value={form.caseNumber} onChange={(e) => set("caseNumber", e.target.value)} /></label></div><div className="case-question-stack"><fieldset className="case-fieldset"><legend>Czy masz postanowienie sądu o umieszczeniu lub przedłużeniu detencji? *</legend><div className="case-choices">{choose("courtOrder", "yes")}{choose("courtOrder", "no")}{choose("courtOrder", "unknown")}</div></fieldset><fieldset className="case-fieldset"><legend>Czy jest zaplanowana deportacja, przekazanie Dublin lub wyjazd? *</legend><div className="case-choices">{choose("removal", "yes")}{choose("removal", "no")}{choose("removal", "unknown")}</div></fieldset>{form.removal === "yes" && <label className="case-field"><span>Znana data deportacji / przekazania</span><input type="date" value={form.removalDate} onChange={(e) => set("removalDate", e.target.value)} /></label>}<fieldset className="case-fieldset"><legend>Czy sprawę prowadzi już prawnik lub organizacja? *</legend><div className="case-choices">{choose("lawyer", "yes")}{choose("lawyer", "no")}</div></fieldset></div>{error && <p className="case-error">{error}</p>}<button className="case-primary" onClick={nextSituation}>Dalej <span>→</span></button></div>}
        {step === "risk" && <div className="case-form-screen"><button className="navigator-back" onClick={() => setStep("situation")}>← Wstecz</button><p className="navigator-eyebrow">02</p><h1>Zdrowie i dokumenty</h1><p className="case-lead">Te informacje pomagają ustalić, co trzeba przekazać prawnikowi od razu.</p><div className="case-question-stack"><fieldset className="case-fieldset"><legend>Czy występują problemy zdrowotne, PTSD, regularne leki albo potrzeba lekarza? *</legend><div className="case-choices">{choose("health", "yes")}{choose("health", "no")}</div></fieldset><fieldset className="case-fieldset"><legend>Czy jest teraz ryzyko samouszkodzenia, zagrożenia życia albo pilna potrzeba lekarza? *</legend><div className="case-choices">{choose("emergency", "yes")}{choose("emergency", "no")}</div></fieldset><fieldset className="case-fieldset"><legend>Czy masz kopie decyzji, postanowień sądu i pism? *</legend><div className="case-choices">{choose("documents", "yes")}{choose("documents", "no")}{choose("documents", "unknown")}</div></fieldset><label className="case-field"><span>Najważniejsze informacje dla prawnika (opcjonalnie)</span><textarea value={form.note} onChange={(e) => set("note", e.target.value)} placeholder="np. data osadzenia, leki, planowana deportacja, kontakt z rodziną" /></label></div>{error && <p className="case-error">{error}</p>}<button className="case-primary" onClick={nextRisk}>Przygotuj plan <span>→</span></button></div>}
        {step === "result" && <div className="case-review"><p className="navigator-eyebrow">PILNE</p><h1>Plan pierwszych działań</h1><p className="case-lead">Przekaż to prawnikowi lub organizacji wraz ze zdjęciami dokumentów. Nie czekaj na idealny komplet.</p><div className="deadline-card urgent"><p>Najwyższy priorytet</p><strong>{highestPriority}</strong>{form.removalDate && <span>Znana data: {form.removalDate}</span>}</div><div className="decision-final-grid"><section><h2>Zrób teraz</h2><ol>{alerts.map((alert) => <li key={alert}>{alert}</li>)}<li>Poproś o potwierdzenie wszystkich zgłoszeń i kopie dokumentów.</li></ol></section><section><h2>Pakiet dla prawnika</h2><ul><li>Miejsce detencji: {form.place}</li><li>Numer sprawy / TZTC: {form.caseNumber || "brak"}</li><li>Postanowienie sądu: {form.courtOrder === "yes" ? "jest" : form.courtOrder === "no" ? "brak" : "nie wiadomo"}</li><li>Planowana deportacja / przekazanie: {form.removal === "yes" ? "tak" : form.removal === "no" ? "nie" : "nie wiadomo"}</li><li>Notatka: {form.note || "brak"}</li></ul></section></div><div className="decision-sources"><a href="https://www.gov.pl/web/udsc/prawa-i-obowiazki--wnioskodawca" target="_blank" rel="noreferrer">Prawa i obowiązki wnioskodawcy — UdSC ↗</a><a href="https://bip.brpo.gov.pl/pl/kategoria-tematyczna/osrodki-dla-cudzoziemcow" target="_blank" rel="noreferrer">Informacje RPO o detencji ↗</a></div><button className="case-primary" onClick={() => window.print()}>Drukuj / zapisz PDF</button><SaveCaseResult moduleType="detention" title="Plan pierwszych działań w detencji" summary={resultSummary} result={{ answers: form, alerts, highestPriority }} /><button className="navigator-back result-back" onClick={() => { setForm(empty); setStep("start"); }}>← Zacznij od nowa</button></div>}
      </section></div>
    {step === "result" && <div className="generated-documents"><article className="sending-instruction lawyer-handoff"><p className="document-warning">PILNE · PAKIET DO PRZEKAZANIA PRAWNIKOWI LUB ORGANIZACJI</p><h2>Detencja — podsumowanie pierwszych działań</h2><div className="handoff-grid"><p><strong>Miejsce detencji:</strong><br />{form.place}</p><p><strong>Numer sprawy / TZTC:</strong><br />{form.caseNumber || "brak"}</p><p><strong>Postanowienie sądu:</strong><br />{form.courtOrder === "yes" ? "jest" : form.courtOrder === "no" ? "brak" : "nie wiadomo"}</p><p><strong>Deportacja / przekazanie:</strong><br />{form.removal === "yes" ? "zaplanowane" : form.removal === "no" ? "niezaplanowane" : "nie wiadomo"}{form.removalDate && <><br />data: {form.removalDate}</>}</p><p><strong>Problemy zdrowotne:</strong><br />{form.health === "yes" ? "tak" : "nie"}</p><p><strong>Pilne zagrożenie:</strong><br />{form.emergency === "yes" ? "tak — natychmiastowa pomoc" : "niezgłoszone"}</p></div><h3>Działania do wykonania teraz</h3><ol>{alerts.map((alert) => <li key={alert}>{alert}</li>)}<li>Poproś o potwierdzenie wszystkich zgłoszeń i kopie dokumentów.</li></ol><h3>Najważniejsza notatka</h3><p className="preserve-lines">{form.note || "Brak dodatkowej notatki."}</p><p className="draft-footer-warning">Ten dokument porządkuje pilne informacje. Nie zastępuje badania lekarskiego, pomocy ratunkowej ani indywidualnej porady prawnej.</p></article></div>}
  </main>;
}

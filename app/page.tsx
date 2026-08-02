"use client";

import { useState } from "react";

const issueOptions = [
  {
    id: "decision",
    label: "Mam negatywną decyzję",
    eyebrow: "PILNY TERMIN",
    tone: "urgent",
    title: "Najpierw ustal datę doręczenia.",
    text: "Od tej daty może biec termin na odwołanie. Poprosimy o wszystkie strony decyzji i kopertę.",
    action: "Sprawdź, ile zostało czasu",
  },
  {
    id: "money",
    label: "Nie przyszły pieniądze",
    eyebrow: "ŚWIADCZENIE",
    tone: "progress",
    title: "Sprawdzimy trzy możliwe przyczyny.",
    text: "Wniosek o pomoc, aktualny adres i korespondencję. Zacznij od daty ostatniej wypłaty.",
    action: "Rozpocznij sprawdzenie",
  },
  {
    id: "detention",
    label: "Jestem w detencji",
    eyebrow: "BEZPIECZEŃSTWO",
    tone: "warning",
    title: "Najpierw sprawdzimy pilne ryzyko.",
    text: "Czy grozi Ci deportacja, potrzebujesz lekarza albo nie możesz skontaktować się z bliskimi lub prawnikiem?",
    action: "Odpowiedz na pilne pytania",
  },
  {
    id: "complex",
    label: "Mam kilka problemów naraz",
    eyebrow: "PLAN DZIAŁANIA",
    tone: "progress",
    title: "Ustalimy, co trzeba zrobić najpierw.",
    text: "Sprawdzimy nocleg, środki do życia, dokumenty, pisma i biegnące terminy.",
    action: "Ułóż mój plan",
  },
] as const;

export default function Home() {
  const [activeIssue, setActiveIssue] = useState(0);
  const issue = issueOptions[activeIssue];

  return (
    <main>
      <header className="site-header">
        <a className="brand" href="#top" aria-label="AzylGo - strona główna">
          <img src="/azylgo-logo.svg" alt="AzylGo" />
        </a>
        <nav className="desktop-nav" aria-label="Główna nawigacja">
          <a href="#jak-dziala">Jak działa</a>
          <a href="/pomoc">Pomoc praktyczna</a>
          <a href="#dla-kogo">Dla kogo</a>
          <a href="#bezpieczenstwo">Bezpieczeństwo</a>
        </nav>
        <div className="header-actions">
          <a className="header-login" href="/logowanie">Zaloguj się</a>
          <a className="header-register" href="/rejestracja">Utwórz konto</a>
          <button className="language-button" type="button" aria-label="Język strony: polski">
            PL
          </button>
        </div>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <p className="kicker">NIEZALEŻNE NARZĘDZIE DLA OSÓB W PROCEDURZE OCHRONY</p>
          <h1>
            Twoje prawa.<br />
            Twój wniosek.<br />
            <span>Krok po kroku.</span>
          </h1>
          <p className="hero-lead">
            AzylGo pomaga zrozumieć dokument, zauważyć pilny termin i przygotować następny krok
            prostym, uporządkowanym językiem.
          </p>
          <div className="hero-actions">
            <a className="button button-primary" href="/rejestracja">
              Utwórz bezpłatne konto <span aria-hidden="true">→</span>
            </a>
            <a className="text-link" href="#jak-dziala">
              Jak to działa
            </a>
          </div>
          <p className="independence-note">
            AzylGo nie jest stroną rządową, Strażą Graniczną ani Urzędem do Spraw Cudzoziemców.
          </p>
        </div>

        <div className="demo-shell" id="demo">
          <div className="demo-topline">
            <span>AZYLGO V1.2</span>
            <span>PL</span>
          </div>
          <h2>Co się stało?</h2>
          <p className="demo-intro">Wybierz zdanie najbliższe Twojej sytuacji.</p>
          <div className="issue-list" role="list" aria-label="Przykładowe sytuacje">
            {issueOptions.map((option, index) => (
              <button
                className={index === activeIssue ? "issue-button active" : "issue-button"}
                key={option.id}
                onClick={() => setActiveIssue(index)}
                type="button"
                aria-pressed={index === activeIssue}
              >
                <span>{option.label}</span>
                <span aria-hidden="true">→</span>
              </button>
            ))}
          </div>
          <div className={`demo-answer ${issue.tone}`} aria-live="polite">
            <p className="answer-eyebrow">{issue.eyebrow}</p>
            <h3>{issue.title}</h3>
            <p>{issue.text}</p>
            <a className="answer-action" href="/rejestracja">
              {issue.action} <span aria-hidden="true">→</span>
            </a>
          </div>
          <p className="demo-disclaimer">Odpowiedzi nie są zapisywane ani wysyłane do AzylGo.</p>
        </div>
      </section>

      <div className="route-strip" aria-label="Zasada działania AzylGo">
        <span className="route-node">1</span>
        <span className="route-line" />
        <p>Mniej chaosu. Jeden konkretny następny krok.</p>
        <span className="route-line" />
        <span className="route-node route-node-final">✓</span>
      </div>

      <section className="content-section how-section" id="jak-dziala">
        <div className="section-heading">
          <p className="section-label">JAK DZIAŁA AZYLGO</p>
          <h2>Nie musisz znać całej procedury.</h2>
          <p>
            Musisz wiedzieć, co zrobić teraz. System zaczyna od Twojej sytuacji, nie od nazwy
            formularza ani numeru artykułu.
          </p>
        </div>
        <div className="steps" aria-label="Trzy kroki działania">
          <article className="step">
            <span>01</span>
            <h3>Powiedz, co się stało</h3>
            <p>Napisz lub nagraj krótką wiadomość po polsku. Jedno zdanie wystarczy na początek.</p>
          </article>
          <article className="step">
            <span>02</span>
            <h3>Dodaj dokument</h3>
            <p>System poprosi tylko o potrzebne strony, sprawdzi dane i zauważy możliwy termin.</p>
          </article>
          <article className="step">
            <span>03</span>
            <h3>Zrób następny krok</h3>
            <p>Otrzymasz wyjaśnienie, listę działań albo dokument po polsku gotowy do sprawdzenia.</p>
          </article>
        </div>
      </section>

      <section className="capabilities-section">
        <div className="capabilities-intro">
          <p className="section-label">OD PROBLEMU DO DZIAŁANIA</p>
          <h2>Jedna sytuacja może oznaczać kilka spraw.</h2>
        </div>
        <div className="capability-list">
          <article>
            <span>→</span>
            <div>
              <h3>Wyjaśnij dokument</h3>
              <p>Co urząd zdecydował, co to oznacza i czego brakuje.</p>
            </div>
          </article>
          <article>
            <span>!</span>
            <div>
              <h3>Zauważ ryzyko</h3>
              <p>Termin, detencja, brak noclegu, zdrowie albo inne pilne zagrożenie.</p>
            </div>
          </article>
          <article>
            <span>⌁</span>
            <div>
              <h3>Przygotuj dokument</h3>
              <p>Odpowiadasz krok po kroku. Pismo powstaje po polsku.</p>
            </div>
          </article>
          <article>
            <span>✓</span>
            <div>
              <h3>Przekaż właściwej osobie</h3>
              <p>Prawnik lub organizacja otrzymuje dostęp tylko w uzgodnionym zakresie.</p>
            </div>
          </article>
        </div>
      </section>

      <section className="audience-section" id="dla-kogo">
        <div className="audience-heading">
          <p className="section-label mint-label">DLA KOGO</p>
          <h2>Jedna droga. Różne role.</h2>
          <p>
            AzylGo ma pomagać osobie, która potrzebuje odpowiedzi, i ludziom, którzy pomagają jej
            przejść przez procedurę.
          </p>
        </div>
        <div className="audience-grid">
          <article>
            <span>01</span>
            <h3>Osoba szukająca ochrony</h3>
            <p>Na każdym etapie sprawy, także w detencji, po zamknięciu postępowania lub po decyzji.</p>
          </article>
          <article>
            <span>02</span>
            <h3>Bliski lub wolontariusz</h3>
            <p>Może pomóc za zgodą osoby, dodać dokumenty i wykonać konkretne zadania.</p>
          </article>
          <article>
            <span>03</span>
            <h3>Prawnik lub fundacja</h3>
            <p>Widzą tylko powierzone profile, terminy i sprawy należące do ich zakresu pracy.</p>
          </article>
        </div>
      </section>

      <section className="language-section" aria-labelledby="language-title">
        <div>
          <p className="section-label">NAJPIERW POLSKI</p>
          <h2 id="language-title">Jedna dopracowana wersja.</h2>
          <p className="language-roadmap">
            Najpierw budujemy pełny, sprawdzony portal po polsku. Kolejne języki dodamy dopiero
            po ustabilizowaniu procedur, dokumentów i sposobu pracy z prawnikami.
          </p>
        </div>
        <div className="language-list" aria-label="Zakres pierwszej wersji">
          <span>Interfejs po polsku</span>
          <span>Pisma po polsku</span>
          <span>Procedury w Polsce</span>
        </div>
      </section>

      <section className="safety-section" id="bezpieczenstwo">
        <div className="safety-icon" aria-hidden="true">
          <img src="/icon-lock.svg" alt="" />
        </div>
        <div className="safety-copy">
          <p className="section-label">ZAUFANIE I BEZPIECZEŃSTWO</p>
          <h2>Twoja historia nie jest ceną za pomoc.</h2>
          <p className="safety-lead">
            AzylGo projektujemy dla danych, których ujawnienie może realnie zaszkodzić. Zbieramy
            tylko to, co potrzebne, pokazujemy kto ma dostęp i zostawiamy kontrolę użytkownikowi.
          </p>
          <div className="safety-points">
            <article>
              <h3>Niezależność</h3>
              <p>Portal wyraźnie odróżnia się od urzędu, Straży Granicznej i kancelarii.</p>
            </article>
            <article>
              <h3>Kontrola dostępu</h3>
              <p>Pełnomocnik i organizacja widzą tylko dane objęte udzielonym dostępem.</p>
            </article>
            <article>
              <h3>Bez ukrytych zgód</h3>
              <p>Użytkownik może poprawić, pobrać i usunąć swoje dane zgodnie z ustalonymi zasadami.</p>
            </article>
            <article>
              <h3>Człowiek przy ważnej decyzji</h3>
              <p>AI przygotowuje i porządkuje. Dokumenty o wysokiej stawce sprawdza specjalista.</p>
            </article>
          </div>
        </div>
      </section>

      <section className="pilot-section">
        <div>
          <p className="section-label pilot-label">DZIAŁAJĄCE MODUŁY</p>
          <h2>Od problemu do gotowego pakietu.</h2>
          <p>
            Odpowiedz krok po kroku. AzylGo sprawdzi pilność, uporządkuje dane i przygotuje
            następny krok po polsku.
          </p>
        </div>
        <div className="pilot-status">
          <span>STATUS</span>
          <strong>Sześć modułów w bezpiecznym panelu</strong>
          <div className="pilot-status-links">
            <a href="/logowanie?returnTo=/sprawa/pieniadze">Brak wypłaty i zmiana adresu →</a>
            <a href="/logowanie?returnTo=/sprawa/negatywna-decyzja">Negatywna decyzja i pilny termin →</a>
            <a href="/logowanie?returnTo=/sprawa/detencja">Detencja i pilne ryzyko →</a>
            <a href="/logowanie?returnTo=/sprawa/kompleksowa">Kilka problemów — pełny plan →</a>
            <a href="/pomoc">Pomoc praktyczna →</a>
            <a href="/logowanie?returnTo=/sprawa/pismo-ogolne">Generator pisma →</a>
          </div>
        </div>
      </section>

      <footer>
        <img src="/azylgo-logo.svg" alt="AzylGo" />
        <p>System jest skomplikowany. Interfejs nie musi być.</p>
        <p className="footer-meta">AzylGo.pl · projekt niezależny · 2026</p>
      </footer>
    </main>
  );
}

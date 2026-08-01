import Link from "next/link";
import { getMessages } from "../content";

const messages = getMessages("pl");
const c = messages.help;

export default function PracticalHelpPage() {
  return (
    <main className="help-page">
      <header className="navigator-header">
        <Link href="/" className="navigator-brand" aria-label="AzylGo">
          <img src="/azylgo-logo.svg" alt="AzylGo" />
        </Link>
        <div className="navigator-header-meta">
          <span>{messages.common.version}</span>
          <span className="language-static">PL</span>
        </div>
      </header>

      <section className="help-hero">
        <Link href="/" className="navigator-home-link"><span aria-hidden="true">←</span> {messages.common.home}</Link>
        <p className="navigator-eyebrow">{c.eyebrow}</p>
        <h1>{c.title}</h1>
        <p className="help-lead">{c.lead}</p>
        <div className="case-alert"><strong>Ważne:</strong> {c.urgentNote}</div>
        <div className="help-hero-actions">
          <Link className="button button-primary" href="/sprawa/kompleksowa">Mam kilka problemów naraz <span>→</span></Link>
          <Link className="text-link" href="/sprawa/pismo-ogolne">Przygotuj pismo</Link>
        </div>
      </section>

      <section className="help-grid" aria-label="Instrukcje praktyczne">
        {c.items.map((item) => (
          <details className="help-card" key={item.id}>
            <summary>
              <span className="help-icon" aria-hidden="true">{item.icon}</span>
              <span><strong>{item.title}</strong><small>{item.summary}</small></span>
              <span className="help-open" aria-hidden="true">+</span>
            </summary>
            <div className="help-details">
              <section><h2>{c.now}</h2><p>{item.now}</p></section>
              <section><h2>{c.prepare}</h2><p>{item.prepare}</p></section>
              <section className="help-avoid"><h2>{c.avoid}</h2><p>{item.avoid}</p></section>
              {"href" in item && item.href && (
                <Link className="case-primary help-action" href={item.href}>{item.action}<span aria-hidden="true">→</span></Link>
              )}
            </div>
          </details>
        ))}
      </section>

      <section className="help-official">
        <div><p className="section-label">KONTAKT URZĘDOWY</p><h2>Sprawdź adres przed wysłaniem.</h2><p>Dane kontaktowe mogą się zmienić. Generator AzylGo korzysta z aktualnych stron organów, ale przed pilną wysyłką zawsze sprawdź adres i właściwy sposób złożenia.</p></div>
        <div className="decision-sources">
          <a href="https://www.gov.pl/web/udsc/biuro-podawcze" target="_blank" rel="noreferrer">Kontakt i biuro podawcze UdSC ↗</a>
          <a href="https://www.gov.pl/web/rada-ds-uchodzcow/dane-kontaktowe" target="_blank" rel="noreferrer">Kontakt Rady do Spraw Uchodźców ↗</a>
        </div>
      </section>

      <footer>
        <img src="/azylgo-logo.svg" alt="AzylGo" />
        <p>Najpierw bezpieczeństwo. Potem termin. Następnie reszta.</p>
        <p className="footer-meta">AzylGo.pl · projekt niezależny · 2026</p>
      </footer>
    </main>
  );
}

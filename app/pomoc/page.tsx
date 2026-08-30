import Link from "next/link";
import { getLegacyWorkspaceMessages, legacyWorkspaceLocale } from "../content";
import { LEGAL_SOURCES } from "../../lib/legal-assurance";

const messages = getLegacyWorkspaceMessages();
const c = messages.help;

export default function PracticalHelpPage() {
  return (
    <main className="help-page" lang={legacyWorkspaceLocale}>
      <header className="navigator-header">
        <Link href="/" className="navigator-brand" aria-label="AzylGo">
          <img src="/azylgo-logo.svg" alt="AzylGo" />
        </Link>
        <div className="navigator-header-meta">
          <span>{messages.common.version}</span>
          <span className="language-static">{messages.common.languageShort}</span>
        </div>
      </header>

      <section className="help-hero">
        <Link href="/" className="navigator-home-link"><span aria-hidden="true">←</span> {messages.common.home}</Link>
        <p className="navigator-eyebrow">{c.eyebrow}</p>
        <h1>{c.title}</h1>
        <p className="help-lead">{c.lead}</p>
        <div className="case-alert"><strong>{c.important}</strong> {c.urgentNote}</div>
        <div className="help-hero-actions">
          <Link className="button button-primary" href="/sprawa/kompleksowa">{c.complexAction} <span>→</span></Link>
          <Link className="text-link" href="/sprawa/pismo-ogolne">{c.letterAction}</Link>
        </div>
      </section>

      <section className="help-grid" aria-label={c.instructionsAria}>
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
        <div><p className="section-label">{c.official.eyebrow}</p><h2>{c.official.title}</h2><p>{c.official.lead}</p></div>
        <div className="decision-sources">
          <a href={LEGAL_SOURCES.udscOffice.url} target="_blank" rel="noreferrer">{c.official.udsc}</a>
          <a href={LEGAL_SOURCES.boardContact.url} target="_blank" rel="noreferrer">{c.official.board}</a>
        </div>
      </section>

      <footer>
        <img src="/azylgo-logo.svg" alt="AzylGo" />
        <p>{c.footer}</p>
        <p className="footer-meta">{c.footerMeta}</p>
      </footer>
    </main>
  );
}

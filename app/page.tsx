import Link from "next/link";
import { getMessages } from "./content";

const c = getMessages("pl").home;

export default function Home() {
  return (
    <main className="landing-page">
      <header className="landing-header">
        <a className="landing-brand" href="#top" aria-label={c.navigation.brandAria}>
          <img src="/azylgo-logo.svg" alt="AzylGo" />
        </a>

        <div className="landing-header-actions">
          <a className="landing-login" href="/logowanie">{c.navigation.signIn}</a>
          <a className="landing-header-register" href="/rejestracja">{c.navigation.register}</a>
          <details className="language-menu">
            <summary aria-label={c.navigation.languageAria}>
              <span className="language-cue" aria-hidden="true">🇵🇱</span>
              <span>{c.navigation.languageCurrent}</span>
              <span className="language-chevron" aria-hidden="true">⌄</span>
            </summary>
            <div className="language-popover">
              <Link href="/" aria-current="page">
                <span className="language-cue" aria-hidden="true">🇵🇱</span>
                <span><strong>{c.navigation.polish}</strong><small>{c.navigation.languageShort}</small></span>
                <span aria-hidden="true">✓</span>
              </Link>
              <a href="/logowanie" lang="ar" dir="rtl">
                <span className="language-code" aria-hidden="true">AR</span>
                <span><strong>{c.navigation.arabic}</strong><small>{c.navigation.arabicNote}</small></span>
              </a>
            </div>
          </details>
        </div>
      </header>

      <section className="landing-hero" id="top">
        <div className="landing-hero-copy">
          <p className="landing-eyebrow">{c.hero.eyebrow}</p>
          <h1>
            {c.hero.titleLineOne}<br />
            {c.hero.titleLineTwo}<br />
            <span>{c.hero.titleAccent}</span>
          </h1>
          <p className="landing-hero-lead">{c.hero.lead}</p>
          <p className="landing-hero-context">{c.hero.context}</p>
          <div className="landing-hero-actions">
            <a className="landing-button landing-button-primary" href="/rejestracja">
              {c.hero.primary}<span aria-hidden="true">→</span>
            </a>
            <a className="landing-text-link" href="/logowanie">{c.hero.secondary}</a>
          </div>
        </div>

        <div className="product-example" aria-label={c.productExample.aria}>
          <div className="product-example-topline">
            <span>{c.productExample.demoLabel}</span>
            <span className="product-example-dots" aria-hidden="true"><i /><i /><i /></span>
          </div>
          <div className="product-example-body">
            <p className="product-example-label">{c.productExample.caseLabel}</p>
            <h2>{c.productExample.title}</h2>
            <p className="product-example-lead">{c.productExample.lead}</p>

            <div className="product-next-action">
              <span className="product-mark product-mark-blue" aria-hidden="true">1</span>
              <div>
                <p>{c.productExample.actionLabel}</p>
                <strong>{c.productExample.actionTitle}</strong>
                <small>{c.productExample.actionMeta}</small>
              </div>
              <span className="product-arrow" aria-hidden="true">→</span>
            </div>

            <div className="product-example-grid">
              <div className="product-mini-card product-mini-warning">
                <span className="product-mark" aria-hidden="true">!</span>
                <p>{c.productExample.dateLabel}</p>
                <strong>{c.productExample.dateTitle}</strong>
                <small>{c.productExample.dateMeta}</small>
              </div>
              <div className="product-mini-card">
                <span className="product-mark" aria-hidden="true">2</span>
                <p>{c.productExample.lawyerLabel}</p>
                <strong>{c.productExample.lawyerTitle}</strong>
                <small>{c.productExample.lawyerMeta}</small>
              </div>
            </div>
          </div>
          <p className="product-example-privacy">
            <span aria-hidden="true">⌁</span>{c.productExample.privacy}
          </p>
        </div>
      </section>

      <section className="landing-benefits" id="jak-pomagamy" aria-labelledby="benefits-title">
        <div className="landing-benefits-intro">
          <p className="landing-eyebrow">{c.benefits.eyebrow}</p>
          <h2 id="benefits-title">{c.benefits.title}</h2>
          <p>{c.benefits.lead}</p>
        </div>
        <div className="landing-benefit-cards">
          {c.benefits.items.map((item) => (
            <article className="landing-benefit-card" key={item.number}>
              <span>{item.number}</span>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
              <small>{item.detail}</small>
            </article>
          ))}
        </div>
      </section>

      <section className="landing-how" aria-labelledby="how-title">
        <div className="landing-section-heading">
          <p className="landing-eyebrow">{c.how.eyebrow}</p>
          <h2 id="how-title">{c.how.title}</h2>
          <p>{c.how.lead}</p>
        </div>
        <ol className="landing-how-steps" aria-label={c.how.stepsAria}>
          {c.how.steps.map((step) => (
            <li key={step.number}>
              <span>{step.number}</span>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="landing-case-space" id="jedna-sprawa" aria-labelledby="case-space-title">
        <div className="landing-case-copy">
          <p className="landing-eyebrow">{c.caseSpace.eyebrow}</p>
          <h2 id="case-space-title">{c.caseSpace.title}</h2>
          <p>{c.caseSpace.lead}</p>
        </div>
        <div className="landing-case-panel">
          <div className="landing-case-list">
            {c.caseSpace.items.map((item, index) => (
              <div key={item.label}>
                <span className="landing-case-index">{String(index + 1).padStart(2, "0")}</span>
                <span><small>{item.label}</small><strong>{item.value}</strong></span>
                <em>{item.status}</em>
              </div>
            ))}
          </div>
          <div className="landing-case-activity">
            <p>{c.caseSpace.activityLabel}</p>
            <strong>{c.caseSpace.activity}</strong>
            <small>{c.caseSpace.activityMeta}</small>
          </div>
        </div>
      </section>

      <section className="landing-audience" id="dla-kogo" aria-labelledby="audience-title">
        <div className="landing-audience-copy">
          <p className="landing-eyebrow">{c.audience.eyebrow}</p>
          <h2 id="audience-title">{c.audience.title}</h2>
          <p>{c.audience.lead}</p>
          <div className="landing-scope-note">
            <strong>{c.audience.boundaryTitle}</strong>
            <p>{c.audience.boundaryText}</p>
          </div>
        </div>
        <ul>
          {c.audience.items.map((item) => (
            <li key={item}><span aria-hidden="true">✓</span>{item}</li>
          ))}
        </ul>
      </section>

      <section className="landing-trust" id="bezpieczenstwo" aria-labelledby="trust-title">
        <div className="landing-trust-heading">
          <p className="landing-eyebrow">{c.trust.eyebrow}</p>
          <h2 id="trust-title">{c.trust.title}</h2>
          <p>{c.trust.lead}</p>
        </div>
        <div className="landing-trust-list">
          {c.trust.items.map((item, index) => (
            <article key={item.title}>
              <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
            </article>
          ))}
        </div>
        <p className="landing-independence-note">{c.trust.independence}</p>
      </section>

      <section className="landing-professionals" aria-labelledby="professionals-title">
        <div className="landing-professionals-copy">
          <p className="landing-eyebrow">{c.professionals.eyebrow}</p>
          <h2 id="professionals-title">{c.professionals.title}</h2>
          <p>{c.professionals.lead}</p>
          <a className="landing-button landing-button-primary" href="/rejestracja?role=lawyer">
            {c.professionals.action}<span aria-hidden="true">→</span>
          </a>
          <small>{c.professionals.note}</small>
        </div>
        <ul>
          {c.professionals.items.map((item) => (
            <li key={item}><span aria-hidden="true">✓</span>{item}</li>
          ))}
        </ul>
      </section>

      <section className="landing-final-cta" aria-labelledby="final-cta-title">
        <div>
          <p className="landing-eyebrow">{c.finalCta.eyebrow}</p>
          <h2 id="final-cta-title">{c.finalCta.title}</h2>
          <p>{c.finalCta.lead}</p>
        </div>
        <div className="landing-final-actions">
          <a className="landing-button landing-button-primary" href="/rejestracja">
            {c.finalCta.primary}<span aria-hidden="true">→</span>
          </a>
          <a className="landing-button landing-button-secondary" href="/logowanie">
            {c.finalCta.secondary}
          </a>
        </div>
      </section>

      <footer className="landing-footer">
        <div>
          <img src="/azylgo-logo.svg" alt="AzylGo" />
          <p>{c.footer.slogan}</p>
        </div>
        <nav aria-label={c.footer.navigationAria}>
          <a href="/logowanie">{c.footer.signIn}</a>
          <a href="/rejestracja">{c.footer.register}</a>
        </nav>
        <p className="landing-footer-meta">{c.footer.meta}</p>
      </footer>
    </main>
  );
}

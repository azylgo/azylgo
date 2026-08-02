"use client";

import { useState } from "react";
import { getMessages } from "./content";

const c = getMessages("pl").home;
const issueOptions = c.demo.issues;

export default function Home() {
  const [activeIssue, setActiveIssue] = useState(0);
  const issue = issueOptions[activeIssue];

  return (
    <main>
      <header className="site-header">
        <a className="brand" href="#top" aria-label={c.navigation.brandAria}>
          <img src="/azylgo-logo.svg" alt="AzylGo" />
        </a>
        <nav className="desktop-nav" aria-label={c.navigation.aria}>
          <a href="#jak-dziala">{c.navigation.how}</a>
          <a href="/pomoc">{c.navigation.practicalHelp}</a>
          <a href="#dla-kogo">{c.navigation.audience}</a>
          <a href="#bezpieczenstwo">{c.navigation.safety}</a>
        </nav>
        <div className="header-actions">
          <a className="header-login" href="/logowanie">{c.navigation.signIn}</a>
          <a className="header-register" href="/rejestracja">{c.navigation.register}</a>
          <button className="language-button" type="button" aria-label={c.navigation.languageAria}>
            {c.navigation.languageShort}
          </button>
        </div>
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <p className="kicker">{c.hero.eyebrow}</p>
          <h1>
            {c.hero.titleLineOne}<br />
            {c.hero.titleLineTwo}<br />
            <span>{c.hero.titleAccent}</span>
          </h1>
          <p className="hero-lead">{c.hero.lead}</p>
          <div className="hero-actions">
            <a className="button button-primary" href="/rejestracja">
              {c.hero.register} <span aria-hidden="true">→</span>
            </a>
            <a className="text-link" href="#jak-dziala">{c.hero.how}</a>
          </div>
          <p className="independence-note">{c.hero.independence}</p>
        </div>

        <div className="demo-shell" id="demo">
          <div className="demo-topline"><span>{c.demo.version}</span><span>{c.navigation.languageShort}</span></div>
          <h2>{c.demo.title}</h2>
          <p className="demo-intro">{c.demo.lead}</p>
          <div className="issue-list" role="list" aria-label={c.demo.listAria}>
            {issueOptions.map((option, index) => (
              <button
                className={index === activeIssue ? "issue-button active" : "issue-button"}
                key={option.id}
                onClick={() => setActiveIssue(index)}
                type="button"
                aria-pressed={index === activeIssue}
              >
                <span>{option.label}</span><span aria-hidden="true">→</span>
              </button>
            ))}
          </div>
          <div className={`demo-answer ${issue.tone}`} aria-live="polite">
            <p className="answer-eyebrow">{issue.eyebrow}</p>
            <h3>{issue.title}</h3>
            <p>{issue.text}</p>
            <a className="answer-action" href="/rejestracja">{issue.action} <span aria-hidden="true">→</span></a>
          </div>
          <p className="demo-disclaimer">{c.demo.disclaimer}</p>
        </div>
      </section>

      <div className="route-strip" aria-label={c.route.aria}>
        <span className="route-node">1</span><span className="route-line" />
        <p>{c.route.text}</p>
        <span className="route-line" /><span className="route-node route-node-final">✓</span>
      </div>

      <section className="content-section how-section" id="jak-dziala">
        <div className="section-heading">
          <p className="section-label">{c.how.eyebrow}</p><h2>{c.how.title}</h2><p>{c.how.lead}</p>
        </div>
        <div className="steps" aria-label={c.how.stepsAria}>
          {c.how.steps.map((step) => (
            <article className="step" key={step.number}><span>{step.number}</span><h3>{step.title}</h3><p>{step.text}</p></article>
          ))}
        </div>
      </section>

      <section className="capabilities-section">
        <div className="capabilities-intro"><p className="section-label">{c.capabilities.eyebrow}</p><h2>{c.capabilities.title}</h2></div>
        <div className="capability-list">
          {c.capabilities.items.map((item) => (
            <article key={item.title}><span>{item.mark}</span><div><h3>{item.title}</h3><p>{item.text}</p></div></article>
          ))}
        </div>
      </section>

      <section className="audience-section" id="dla-kogo">
        <div className="audience-heading"><p className="section-label mint-label">{c.audience.eyebrow}</p><h2>{c.audience.title}</h2><p>{c.audience.lead}</p></div>
        <div className="audience-grid">
          {c.audience.items.map((item) => (
            <article key={item.number}><span>{item.number}</span><h3>{item.title}</h3><p>{item.text}</p></article>
          ))}
        </div>
      </section>

      <section className="language-section" aria-labelledby="language-title">
        <div><p className="section-label">{c.language.eyebrow}</p><h2 id="language-title">{c.language.title}</h2><p className="language-roadmap">{c.language.lead}</p></div>
        <div className="language-list" aria-label={c.language.scopeAria}>{c.language.items.map((item) => <span key={item}>{item}</span>)}</div>
      </section>

      <section className="safety-section" id="bezpieczenstwo">
        <div className="safety-icon" aria-hidden="true"><img src="/icon-lock.svg" alt="" /></div>
        <div className="safety-copy">
          <p className="section-label">{c.safety.eyebrow}</p><h2>{c.safety.title}</h2><p className="safety-lead">{c.safety.lead}</p>
          <div className="safety-points">{c.safety.items.map((item) => <article key={item.title}><h3>{item.title}</h3><p>{item.text}</p></article>)}</div>
        </div>
      </section>

      <section className="pilot-section">
        <div><p className="section-label pilot-label">{c.modules.eyebrow}</p><h2>{c.modules.title}</h2><p>{c.modules.lead}</p></div>
        <div className="pilot-status">
          <span>{c.modules.statusLabel}</span><strong>{c.modules.status}</strong>
          <div className="pilot-status-links">{c.modules.links.map((link) => <a href={link.href} key={link.href}>{link.label} →</a>)}</div>
        </div>
      </section>

      <footer><img src="/azylgo-logo.svg" alt="AzylGo" /><p>{c.footer.slogan}</p><p className="footer-meta">{c.footer.meta}</p></footer>
    </main>
  );
}

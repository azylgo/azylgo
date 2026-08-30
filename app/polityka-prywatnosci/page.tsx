import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { privacyPolicyPl } from "../content/privacy-policy-pl";
import styles from "./privacy-policy.module.css";

export const metadata: Metadata = {
  title: privacyPolicyPl.metadata.title,
  description: privacyPolicyPl.metadata.description,
};

const RICH_TEXT_TOKEN_PATTERN =
  /(\{privacyEmail\}|\{uodo\}|\{openid\}|\{scopeEmail\}|\{profile\})/g;

function RichText({ message }: { message: string }) {
  return message.split(RICH_TEXT_TOKEN_PATTERN).map((part, index) => {
    let content: ReactNode = part;

    switch (part) {
      case "{privacyEmail}":
        content = (
          <a href={`mailto:${privacyPolicyPl.links.privacyEmail}`}>
            {privacyPolicyPl.links.privacyEmail}
          </a>
        );
        break;
      case "{uodo}":
        content = (
          <a href={privacyPolicyPl.links.uodo.href}>
            {privacyPolicyPl.links.uodo.label}
          </a>
        );
        break;
      case "{openid}":
        content = <code>{privacyPolicyPl.links.googleScopes.openid}</code>;
        break;
      case "{scopeEmail}":
        content = <code>{privacyPolicyPl.links.googleScopes.email}</code>;
        break;
      case "{profile}":
        content = <code>{privacyPolicyPl.links.googleScopes.profile}</code>;
        break;
    }

    return <Fragment key={`${part}-${index}`}>{content}</Fragment>;
  });
}

export default function PrivacyPolicyPage() {
  const copy = privacyPolicyPl;

  return (
    <div className={styles.page} lang={copy.locale} dir={copy.direction}>
      <header className={styles.header}>
        <Link href="/" aria-label={copy.navigation.homeAriaLabel}>
          <Image
            src="/azylgo-logo.svg"
            alt={copy.navigation.logoAlt}
            width={145}
            height={42}
            priority
          />
        </Link>
        <Link className={styles.homeLink} href="/">
          {copy.navigation.homeLabel}
        </Link>
      </header>

      <main className={styles.policy}>
        <p className={styles.eyebrow}>{copy.document.eyebrow}</p>
        <h1>{copy.document.title}</h1>
        <p className={styles.updated}>{copy.document.effectiveDate}</p>
        <p className={styles.lead}>{copy.document.lead}</p>

        <aside className={styles.summary} aria-label={copy.summary.ariaLabel}>
          <strong>{copy.summary.title}</strong>
          <ul>
            {copy.summary.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </aside>

        <section>
          <h2>{copy.sections.controller.heading}</h2>
          <p>
            <RichText message={copy.sections.controller.contact} />
          </p>
          <p>{copy.sections.controller.independence}</p>
        </section>

        <section>
          <h2>{copy.sections.dataCategories.heading}</h2>
          <ul>
            {copy.sections.dataCategories.items.map((item) => (
              <li key={item.label}>
                <strong>{item.label}</strong>{" "}
                <RichText message={item.body} />
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h2>{copy.sections.legalBases.heading}</h2>
          <ul>
            {copy.sections.legalBases.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        <section>
          <h2>{copy.sections.googleSignIn.heading}</h2>
          <p>{copy.sections.googleSignIn.access}</p>
          <p>{copy.sections.googleSignIn.use}</p>
        </section>

        <section>
          <h2>{copy.sections.providers.heading}</h2>
          <p>{copy.sections.providers.infrastructure}</p>
          <p>{copy.sections.providers.sharing}</p>
        </section>

        <section>
          <h2>{copy.sections.artificialIntelligence.heading}</h2>
          <p>{copy.sections.artificialIntelligence.processing}</p>
          <p>{copy.sections.artificialIntelligence.limitations}</p>
        </section>

        <section>
          <h2>{copy.sections.retention.heading}</h2>
          <p>{copy.sections.retention.activeAccount}</p>
          <p>
            <RichText message={copy.sections.retention.deletion} />
          </p>
        </section>

        <section>
          <h2>{copy.sections.cookiesAndSecurity.heading}</h2>
          <p>{copy.sections.cookiesAndSecurity.body}</p>
        </section>

        <section>
          <h2>{copy.sections.rights.heading}</h2>
          <p>
            <RichText message={copy.sections.rights.body} />
          </p>
        </section>

        <section>
          <h2>{copy.sections.changes.heading}</h2>
          <p>{copy.sections.changes.body}</p>
        </section>
      </main>
    </div>
  );
}

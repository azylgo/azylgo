import Link from "next/link";

import {
  AZYLGO_LOCALE_META,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import { capabilityLanguageBoundaryMessages } from "../content/capability-language-boundary";

export type CapabilityLanguageBoundaryProps = {
  locale: AzylGoLocale;
  supportedLocales: readonly AzylGoLocale[];
  backHref?: string;
  changeLanguageHref?: string;
};

export default function CapabilityLanguageBoundary({
  locale,
  supportedLocales,
  backHref = "/konto",
  changeLanguageHref,
}: CapabilityLanguageBoundaryProps) {
  const copy = capabilityLanguageBoundaryMessages(locale);
  const localeMeta = AZYLGO_LOCALE_META[locale];
  const availableLocales = supportedLocales.filter(
    (supportedLocale, index) => supportedLocales.indexOf(supportedLocale) === index,
  );

  return (
    <section
      className="account-form-panel"
      lang={localeMeta.htmlLang}
      dir={localeMeta.direction}
      aria-labelledby="capability-language-boundary-title"
    >
      <p className="navigator-eyebrow">{copy.eyebrow}</p>
      <h2 id="capability-language-boundary-title">{copy.title}</h2>
      <p>{copy.lead}</p>

      <h3>{copy.availableLanguages}</h3>
      <div className="language-list" role="list" aria-label={copy.availableLanguages}>
        {availableLocales.map((supportedLocale) => {
          const supportedMeta = AZYLGO_LOCALE_META[supportedLocale];
          return (
            <span
              key={supportedLocale}
              role="listitem"
              lang={supportedMeta.htmlLang}
              dir={supportedMeta.direction}
            >
              {supportedMeta.label}
            </span>
          );
        })}
      </div>

      <div className="account-login-actions">
        <Link className="button button-primary" href={backHref}>{copy.backAccount}</Link>
        {changeLanguageHref ? (
          <Link className="button button-secondary" href={changeLanguageHref}>{copy.changeLanguage}</Link>
        ) : null}
      </div>
    </section>
  );
}

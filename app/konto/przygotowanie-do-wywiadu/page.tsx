import Link from "next/link";
import { v122ProtectionInterviewMessages } from "../../content/v122-protection-interview-locales";
import { getV122ProtectionInterviewState } from "../../../db/v122-protection-interview";
import { getPortalUser } from "../../../lib/portal-auth";
import { AZYLGO_RELEASE } from "../../../lib/release";
import { isV118Enabled } from "../../../lib/v118-feature";
import { V118_LOCALE_META } from "../../../lib/v118-locale";
import V122ProtectionInterview from "../V122ProtectionInterview";

export const dynamic = "force-dynamic";

function Header({ locale = "pl" }: { locale?: keyof typeof V118_LOCALE_META }) {
  const messages = v122ProtectionInterviewMessages(locale);
  return (
    <header className="navigator-header">
      <Link href="/" className="navigator-brand" aria-label="AzylGo">
        <img src="/azylgo-logo.svg" alt="AzylGo" />
      </Link>
      <div className="navigator-header-meta">
        <Link href="/konto">← {messages.returnAccount}</Link>
        <span>AzylGo {AZYLGO_RELEASE}</span>
        <span className="language-static">{V118_LOCALE_META[locale].shortLabel}</span>
      </div>
    </header>
  );
}

function ClosedState({
  title,
  lead,
  href = "/konto",
  action = "Wróć do konta →",
}: {
  title: string;
  lead: string;
  href?: string;
  action?: string;
}) {
  return (
    <main className="account-page">
      <Header />
      <section className="account-closed">
        <h1>{title}</h1>
        <p>{lead}</p>
        <Link className="button button-primary" href={href}>{action}</Link>
      </section>
    </main>
  );
}

export default async function ProtectionInterviewPage() {
  const user = await getPortalUser();
  if (!user) {
    return (
      <ClosedState
        title="Zaloguj się, aby przygotować historię do interview."
        lead="Odpowiedzi są zapisywane w prywatnym profilu i nie są wysyłane automatycznie."
        href="/logowanie"
        action="Zaloguj się →"
      />
    );
  }
  if (!isV118Enabled()) {
    return <ClosedState title="Ta część nie jest jeszcze włączona." lead="Wróć do konta i wybierz dostępny następny krok." />;
  }

  try {
    const state = await getV122ProtectionInterviewState(user);
    return (
      <main className="account-page">
        <Header locale={state.input.locale} />
        <V122ProtectionInterview initialState={state} />
      </main>
    );
  } catch (error) {
    console.error(JSON.stringify({ message: "v122.protection_interview_page_failed" }));
    return (
      <ClosedState
        title="Nie udało się otworzyć przygotowania do interview."
        lead="Ta ścieżka jest dostępna dla osoby w procedurze ochrony przed interview albo podczas porządkowania wcześniejszych odpowiedzi. Zapisane dane nie zostały usunięte."
      />
    );
  }
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { getIntakeDocumentState, type IntakeDocumentState } from "../../db/intake-documents";
import { getIntakeR1State } from "../../db/intake-r1";
import { getLifeToLawState, type LifeToLawState } from "../../db/life-to-law";
import { ensureAccount, isIntakeR1SelfAccount } from "../../db/portal";
import { getPortalUser } from "../../lib/portal-auth";
import { isIntakeR1Enabled } from "../../lib/intake-r1-feature";
import { isLifeToLawEnabled } from "../../lib/life-to-law-feature";
import { resolveAuthPageLocale } from "../components/auth-page-locale";
import { accountStatusR1Messages } from "../content/account-status-r1";
import { cabinetMessages } from "../../shared/i18n/cabinet";
import AccountWorkspaceR2 from "./AccountWorkspaceR2";
import IntakeR1SituationCorrection from "./sytuacja/IntakeR1SituationCorrection";

export default async function ApplicantJourneyPage({
  view = "home",
}: { view?: "home" | "life-to-law" | "situation" }) {
  // Pages can execute alongside their layout. Retain the same server-side
  // authority check before reading any saved answers or document metadata.
  const user = await getPortalUser();
  if (!user) redirect("/logowanie?returnTo=%2Fkonto");
  const { account } = await ensureAccount(user);
  if (!isIntakeR1SelfAccount(account)) redirect("/onboarding");
  const locale = (await resolveAuthPageLocale(undefined, user)).locale;
  const intake = await getIntakeR1State(user, account);
  if (intake.status !== "documents") redirect("/onboarding");
  if (view === "situation") {
    return <IntakeR1SituationCorrection initialLocale={locale} initialState={intake} />;
  }

  let loaded: readonly [IntakeDocumentState, LifeToLawState] | null = null;
  try {
    loaded = await Promise.all([
      getIntakeDocumentState(user, account),
      isLifeToLawEnabled() ? getLifeToLawState(user, account) : Promise.resolve({ sessions: [] }),
    ]);
  } catch {
    console.error(JSON.stringify({ event: "account.journey_load_failed" }));
    const copy = accountStatusR1Messages(locale);
    const cabinet = cabinetMessages(locale);
    return (
      <section role="alert">
        <h1>{copy.unavailableTitle}</h1>
        <p>{copy.unavailableLead}</p>
        <Link className="button button-primary" href={view === "home" ? "/konto" : "/konto/pytania"}>{copy.retry}</Link>
        <Link className="button button-secondary" href="/konto/dokumenty/nowe">{cabinet.actions.addDocuments}</Link>
      </section>
    );
  }
  const [documents, lifeToLaw] = loaded;
  return (
    <AccountWorkspaceR2
      initialLocale={locale}
      initialIntakeState={intake}
      initialDocumentState={documents}
      initialLifeToLawState={lifeToLaw}
      initialView={view}
      intakeEnabled={isIntakeR1Enabled()}
      lifeToLawEnabled={isLifeToLawEnabled()}
    />
  );
}

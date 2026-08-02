import Link from "next/link";
import { redirect } from "next/navigation";
import AuthForm from "../components/AuthForm";
import { getPortalUser } from "../../lib/portal-auth";
import { getMessages } from "../content";

const c = getMessages("pl").auth;

export const dynamic = "force-dynamic";

export default async function RegistrationPage() {
  if (await getPortalUser()) redirect("/konto");
  return (
    <main className="auth-page">
      <header className="auth-header"><Link href="/" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link><span>{c.languageShort}</span></header>
      <section className="auth-card auth-card-wide">
        <div className="auth-intro"><p className="navigator-eyebrow">{c.registration.eyebrow}</p><h1>{c.registration.title}</h1><p>{c.registration.lead}</p><div className="auth-trust"><strong>{c.registration.trustTitle}</strong><p>{c.registration.trustText}</p></div></div>
        <AuthForm mode="sign-up" />
      </section>
    </main>
  );
}

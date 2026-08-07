import Link from "next/link";
import { redirect } from "next/navigation";
import AuthForm from "../components/AuthForm";
import { getPortalUser } from "../../lib/portal-auth";
import { getMessages } from "../content";

const c = getMessages("pl").auth;

export const dynamic = "force-dynamic";

function safeReturnTo(value: string | undefined) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/konto";
  return value.slice(0, 500);
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ returnTo?: string }> }) {
  const params = await searchParams;
  const returnTo = safeReturnTo(params.returnTo);
  if (await getPortalUser()) redirect(returnTo);
  return (
    <main className="auth-page">
      <header className="auth-header"><Link href="/" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link><span>{c.languageShort}</span></header>
      <section className="auth-card">
        <div className="auth-intro"><p className="navigator-eyebrow">{c.login.eyebrow}</p><h1>{c.login.title}</h1><p>{c.login.lead}</p><ul className="auth-login-benefits">{c.login.benefits.map((item) => <li key={item}><span aria-hidden="true">✓</span>{item}</li>)}</ul></div>
        <AuthForm mode="sign-in" returnTo={returnTo} />
      </section>
    </main>
  );
}

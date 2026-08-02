import Link from "next/link";
import { redirect } from "next/navigation";
import AuthForm from "../components/AuthForm";
import { getPortalUser } from "../../lib/portal-auth";

export const dynamic = "force-dynamic";

function safeReturnTo(value: string | undefined) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/konto";
  return value.slice(0, 500);
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ returnTo?: string }> }) {
  if (await getPortalUser()) redirect("/konto");
  const params = await searchParams;
  return (
    <main className="auth-page">
      <header className="auth-header"><Link href="/" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link><span>PL</span></header>
      <section className="auth-card">
        <div className="auth-intro"><p className="navigator-eyebrow">BEZPIECZNY PANEL</p><h1>Zaloguj się do AzylGo.</h1><p>Otwórz swoje profile, dokumenty, terminy i sprawy powierzone Ci przez inne osoby.</p></div>
        <AuthForm mode="sign-in" returnTo={safeReturnTo(params.returnTo)} />
      </section>
    </main>
  );
}

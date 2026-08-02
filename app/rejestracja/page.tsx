import Link from "next/link";
import { redirect } from "next/navigation";
import AuthForm from "../components/AuthForm";
import { getPortalUser } from "../../lib/portal-auth";

export const dynamic = "force-dynamic";

export default async function RegistrationPage() {
  if (await getPortalUser()) redirect("/konto");
  return (
    <main className="auth-page">
      <header className="auth-header"><Link href="/" aria-label="AzylGo"><img src="/azylgo-logo.svg" alt="AzylGo" /></Link><span>PL</span></header>
      <section className="auth-card auth-card-wide">
        <div className="auth-intro"><p className="navigator-eyebrow">OTWARTA REJESTRACJA</p><h1>Jedno konto. Różne role.</h1><p>Załóż konto dla siebie. Profil konkretnej osoby możesz utworzyć później — dla siebie albo dla kogoś, komu pomagasz.</p><div className="auth-trust"><strong>Co oddzielamy</strong><p>Konto służy do logowania. Profil osoby zawiera dane jej sprawy. Dostęp pełnomocnika jest osobnym, odwoływalnym połączeniem.</p></div></div>
        <AuthForm mode="sign-up" />
      </section>
    </main>
  );
}

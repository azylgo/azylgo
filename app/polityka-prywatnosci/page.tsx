import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import styles from "./privacy-policy.module.css";

export const metadata: Metadata = {
  title: "Polityka prywatności | AzylGo",
  description: "Jak AzylGo zbiera, wykorzystuje, przechowuje i chroni dane użytkowników.",
};

const PRIVACY_EMAIL = "admin@azylgo.pl";

export default function PrivacyPolicyPage() {
  return (
    <div className={styles.page} lang="pl" dir="ltr">
      <header className={styles.header}>
        <Link href="/" aria-label="AzylGo — strona główna">
          <Image src="/azylgo-logo.svg" alt="AzylGo" width={145} height={42} priority />
        </Link>
        <Link className={styles.homeLink} href="/">Wróć na stronę główną</Link>
      </header>

      <main className={styles.policy}>
        <p className={styles.eyebrow}>Informacja o danych</p>
        <h1>Polityka prywatności AzylGo</h1>
        <p className={styles.updated}>Obowiązuje od 29 sierpnia 2026 r.</p>
        <p className={styles.lead}>
          AzylGo pomaga porządkować informacje, dokumenty i następne kroki w
          sprawach ochrony międzynarodowej i migracji. Ta polityka wyjaśnia,
          jakie dane przetwarzamy, po co to robimy i jakie masz prawa.
        </p>

        <aside className={styles.summary} aria-label="Najważniejsze informacje">
          <strong>W skrócie</strong>
          <ul>
            <li>Nie sprzedajemy danych i nie używamy ich do reklam.</li>
            <li>Logowanie Google jest dobrowolne i służy wyłącznie dostępowi do konta.</li>
            <li>Nie uzyskujemy dostępu do Gmaila, Dysku Google ani kontaktów.</li>
            <li>Analiza dokumentu przez AI uruchamia się dopiero po działaniu użytkownika.</li>
            <li>
              Żądanie usunięcia można rozpocząć w koncie; sprawy powiązane wymagają osobnej obsługi.
            </li>
          </ul>
        </aside>

        <section>
          <h2>1. Administrator i kontakt</h2>
          <p>
            Administratorem danych przetwarzanych w serwisie azylgo.pl jest
            operator niezależnego projektu AzylGo. W sprawach prywatności,
            realizacji praw lub bezpieczeństwa danych napisz na{" "}
            <a href={"mailto:" + PRIVACY_EMAIL}>{PRIVACY_EMAIL}</a>.
          </p>
          <p>
            AzylGo nie jest urzędem, Strażą Graniczną ani kancelarią prawną.
            Dane nie są automatycznie przekazywane żadnemu urzędowi.
          </p>
        </section>

        <section>
          <h2>2. Jakie dane przetwarzamy</h2>
          <ul>
            <li>
              <strong>Konto i logowanie:</strong> adres e-mail, wewnętrzny
              identyfikator konta, stan weryfikacji adresu, bezpieczny skrót
              hasła przy logowaniu e-mail oraz dane sesji.
            </li>
            <li>
              <strong>Logowanie Google:</strong> identyfikator konta Google,
              adres e-mail, informację o jego weryfikacji, podstawowe dane
              profilu zwrócone w zakresach <code>openid</code>, <code>email</code>
              i <code>profile</code> oraz techniczne dane OAuth potrzebne do
              utrzymania powiązania konta.
            </li>
            <li>
              <strong>Dane sprawy:</strong> odpowiedzi, daty, statusy, dane
              kontaktowe, informacje o postępowaniu, zdrowiu, bezpieczeństwie
              lub innych okolicznościach, które użytkownik zdecyduje się podać.
            </li>
            <li>
              <strong>Dokumenty:</strong> przesłane pliki i zdjęcia, ich dane
              techniczne oraz tekst i wyniki analizy powstałe na żądanie użytkownika.
            </li>
            <li>
              <strong>Bezpieczeństwo i działanie serwisu:</strong> adres IP,
              znaczniki czasu, zdarzenia logowania, ograniczenia liczby żądań,
              niezbędne pliki cookie oraz logi błędów i działania usługi.
            </li>
          </ul>
        </section>

        <section>
          <h2>3. Po co i na jakiej podstawie</h2>
          <ul>
            <li>
              Prowadzimy konto, zapisujemy wybrane dane i udostępniamy funkcje
              AzylGo w celu wykonania usługi żądanej przez użytkownika
              (art. 6 ust. 1 lit. b RODO).
            </li>
            <li>
              Zapobiegamy nadużyciom, zabezpieczamy konta, diagnozujemy błędy i
              chronimy integralność usługi w prawnie uzasadnionym interesie
              AzylGo i użytkowników (art. 6 ust. 1 lit. f RODO).
            </li>
            <li>
              Jeżeli użytkownik zapisze dane szczególnej kategorii potrzebne
              do przygotowania, dochodzenia lub obrony roszczeń prawnych,
              przetwarzamy je wyłącznie w tym celu (art. 9 ust. 2 lit. f RODO).
            </li>
            <li>
              Obowiązki wynikające z prawa realizujemy na podstawie
              art. 6 ust. 1 lit. c RODO, gdy mają zastosowanie.
            </li>
          </ul>
        </section>

        <section>
          <h2>4. Logowanie przez Google</h2>
          <p>
            Po wybraniu przycisku Google kierujemy użytkownika do Google i
            otrzymujemy tylko dane potrzebne do utworzenia lub odnalezienia
            konta AzylGo. Używamy ich do logowania, ochrony konta i powiązania
            sesji. Nie odczytujemy poczty, plików, kalendarza ani kontaktów.
          </p>
          <p>
            Danych Google nie sprzedajemy, nie wykorzystujemy do reklam,
            profilowania marketingowego ani trenowania modeli. Nie
            przekazujemy ich innym podmiotom poza dostawcami niezbędnymi do
            działania usługi, przypadkami wyraźnie zainicjowanymi przez
            użytkownika i obowiązkami prawnymi.
          </p>
        </section>

        <section>
          <h2>5. Dostawcy i udostępnianie</h2>
          <p>
            Cloudflare zapewnia hosting, bazę danych D1, magazyn plików R2,
            wysyłkę wiadomości systemowych, zabezpieczenia, logi techniczne i
            — po uruchomieniu analizy dokumentu — Workers AI. Google działa jako
            dostawca tożsamości wyłącznie wtedy, gdy użytkownik wybierze
            logowanie Google.
          </p>
          <p>
            Dokumenty mogą zostać udostępnione uprawnionemu profilowi lub
            organizacji tylko przez funkcję dostępu uruchomioną przez
            użytkownika. Dostawcy mogą przetwarzać dane poza Europejskim
            Obszarem Gospodarczym na podstawie stosowanych przez nich
            mechanizmów ochrony danych.
          </p>
        </section>

        <section>
          <h2>6. AI i decyzje</h2>
          <p>
            Analiza dokumentu przez Cloudflare Workers AI rozpoczyna się dopiero
            po świadomym działaniu użytkownika. Plik i wynik służą odczytaniu i
            uporządkowaniu treści. AzylGo nie używa danych sprawy do trenowania
            własnych modeli, a Cloudflare deklaruje, że treści klientów Workers
            AI nie są używane do trenowania modeli bez wyraźnej zgody.
          </p>
          <p>
            OCR i AI mogą się mylić. AzylGo nie podejmuje wyłącznie
            zautomatyzowanych decyzji wywołujących skutki prawne i nie zastępuje
            sprawdzenia oryginalnego dokumentu ani porady uprawnionej osoby.
          </p>
        </section>

        <section>
          <h2>7. Okres przechowywania i usunięcie</h2>
          <p>
            Dane aktywnego konta przechowujemy do czasu usunięcia przez
            użytkownika, zamknięcia odpowiedniego procesu albo utraty celu
            przetwarzania. Sesje, linki weryfikacyjne i reset hasła wygasają
            zgodnie z ustawieniami bezpieczeństwa; samo wygaśnięcie nie zawsze
            oznacza natychmiastowe fizyczne usunięcie rekordu.
          </p>
          <p>
            Po przyjęciu samoobsługowego żądania dostęp kończy się natychmiast.
            Rozpoczynamy usuwanie danych konta i bieżącego formularza objętych
            samoobsługą, ale obecnie nie gwarantujemy stałego terminu ich
            fizycznego usunięcia ze wszystkich systemów. Jeżeli konto jest
            powiązane z pracą, uprawnieniami albo zapisami, których nie można
            bezpiecznie usunąć automatycznie, samoobsługa zatrzyma się; wtedy
            napisz na{" "}
            <a href={"mailto:" + PRIVACY_EMAIL}>{PRIVACY_EMAIL}</a>. Pozbawiony
            treści i danych identyfikacyjnych zapis zdarzenia usunięcia może
            pozostać w celu ochrony usługi i wykazania wykonania żądania. Logi
            techniczne i kopie dostawcy
            są przechowywane przez okres wynikający z jego ustawień, celów
            bezpieczeństwa i obowiązków prawnych.
          </p>
        </section>

        <section>
          <h2>8. Pliki cookie i bezpieczeństwo</h2>
          <p>
            Używamy wyłącznie plików cookie niezbędnych do sesji, ochrony
            logowania OAuth, zapamiętania języka i zapobiegania nadużyciom. Nie
            używamy reklamowych plików cookie ani zewnętrznej analityki
            marketingowej. Stosujemy szyfrowane połączenia, ograniczenia
            dostępu, kontrolę sesji i szyfrowanie wybranych danych wrażliwych.
          </p>
        </section>

        <section>
          <h2>9. Twoje prawa</h2>
          <p>
            Możesz żądać dostępu, kopii, sprostowania, usunięcia, ograniczenia
            przetwarzania, przeniesienia danych lub wnieść sprzeciw — zależnie
            od podstawy i okoliczności. Żądanie usunięcia konta można rozpocząć
            w jego ustawieniach; jeżeli bezpieczna samoobsługa nie obejmuje
            powiązanych danych, a także w pozostałych sprawach, napisz na{" "}
            <a href={"mailto:" + PRIVACY_EMAIL}>{PRIVACY_EMAIL}</a>. Możesz
            także złożyć skargę do Prezesa Urzędu Ochrony Danych Osobowych
            przez <a href="https://uodo.gov.pl/">uodo.gov.pl</a>.
          </p>
        </section>

        <section>
          <h2>10. Zmiany polityki</h2>
          <p>
            Zmienimy tę stronę, gdy zmieni się sposób działania AzylGo,
            dostawca lub zakres danych. Nowa data obowiązywania będzie widoczna
            na początku polityki.
          </p>
        </section>
      </main>
    </div>
  );
}

/**
 * Fixed Polish legal copy for the public privacy policy.
 *
 * This catalog is intentionally not a multilingual product fallback. Keep the
 * document in Polish until an independently reviewed legal translation exists.
 * Rich-text placeholders preserve complete messages while the page supplies
 * the existing links and code semantics.
 */
export const privacyPolicyPl = {
  locale: "pl",
  direction: "ltr",
  capability: "fixedPolishLegal",
  metadata: {
    title: "Polityka prywatności | AzylGo",
    description: "Jak AzylGo zbiera, wykorzystuje, przechowuje i chroni dane użytkowników.",
  },
  navigation: {
    homeAriaLabel: "AzylGo — strona główna",
    logoAlt: "AzylGo",
    homeLabel: "Wróć na stronę główną",
  },
  document: {
    eyebrow: "Informacja o danych",
    title: "Polityka prywatności AzylGo",
    effectiveDate: "Obowiązuje od 29 sierpnia 2026 r.",
    lead: "AzylGo pomaga porządkować informacje, dokumenty i następne kroki w sprawach ochrony międzynarodowej i migracji. Ta polityka wyjaśnia, jakie dane przetwarzamy, po co to robimy i jakie masz prawa.",
  },
  summary: {
    ariaLabel: "Najważniejsze informacje",
    title: "W skrócie",
    items: [
      "Nie sprzedajemy danych i nie używamy ich do reklam.",
      "Logowanie Google jest dobrowolne i służy wyłącznie dostępowi do konta.",
      "Nie uzyskujemy dostępu do Gmaila, Dysku Google ani kontaktów.",
      "Analiza dokumentu przez AI uruchamia się dopiero po działaniu użytkownika.",
      "Żądanie usunięcia można rozpocząć w koncie; sprawy powiązane wymagają osobnej obsługi.",
    ],
  },
  links: {
    privacyEmail: "admin@azylgo.pl",
    uodo: {
      label: "uodo.gov.pl",
      href: "https://uodo.gov.pl/",
    },
    googleScopes: {
      openid: "openid",
      email: "email",
      profile: "profile",
    },
  },
  sections: {
    controller: {
      heading: "1. Administrator i kontakt",
      contact: "Administratorem danych przetwarzanych w serwisie azylgo.pl jest operator niezależnego projektu AzylGo. W sprawach prywatności, realizacji praw lub bezpieczeństwa danych napisz na {privacyEmail}.",
      independence: "AzylGo nie jest urzędem, Strażą Graniczną ani kancelarią prawną. Dane nie są automatycznie przekazywane żadnemu urzędowi.",
    },
    dataCategories: {
      heading: "2. Jakie dane przetwarzamy",
      items: [
        {
          label: "Konto i logowanie:",
          body: "adres e-mail, wewnętrzny identyfikator konta, stan weryfikacji adresu, bezpieczny skrót hasła przy logowaniu e-mail oraz dane sesji.",
        },
        {
          label: "Logowanie Google:",
          body: "identyfikator konta Google, adres e-mail, informację o jego weryfikacji, podstawowe dane profilu zwrócone w zakresach {openid}, {scopeEmail} i {profile} oraz techniczne dane OAuth potrzebne do utrzymania powiązania konta.",
        },
        {
          label: "Dane sprawy:",
          body: "odpowiedzi, daty, statusy, dane kontaktowe, informacje o postępowaniu, zdrowiu, bezpieczeństwie lub innych okolicznościach, które użytkownik zdecyduje się podać.",
        },
        {
          label: "Dokumenty:",
          body: "przesłane pliki i zdjęcia, ich dane techniczne oraz tekst i wyniki analizy powstałe na żądanie użytkownika.",
        },
        {
          label: "Bezpieczeństwo i działanie serwisu:",
          body: "adres IP, znaczniki czasu, zdarzenia logowania, ograniczenia liczby żądań, niezbędne pliki cookie oraz logi błędów i działania usługi.",
        },
      ],
    },
    legalBases: {
      heading: "3. Po co i na jakiej podstawie",
      items: [
        "Prowadzimy konto, zapisujemy wybrane dane i udostępniamy funkcje AzylGo w celu wykonania usługi żądanej przez użytkownika (art. 6 ust. 1 lit. b RODO).",
        "Zapobiegamy nadużyciom, zabezpieczamy konta, diagnozujemy błędy i chronimy integralność usługi w prawnie uzasadnionym interesie AzylGo i użytkowników (art. 6 ust. 1 lit. f RODO).",
        "Jeżeli użytkownik zapisze dane szczególnej kategorii potrzebne do przygotowania, dochodzenia lub obrony roszczeń prawnych, przetwarzamy je wyłącznie w tym celu (art. 9 ust. 2 lit. f RODO).",
        "Obowiązki wynikające z prawa realizujemy na podstawie art. 6 ust. 1 lit. c RODO, gdy mają zastosowanie.",
      ],
    },
    googleSignIn: {
      heading: "4. Logowanie przez Google",
      access: "Po wybraniu przycisku Google kierujemy użytkownika do Google i otrzymujemy tylko dane potrzebne do utworzenia lub odnalezienia konta AzylGo. Używamy ich do logowania, ochrony konta i powiązania sesji. Nie odczytujemy poczty, plików, kalendarza ani kontaktów.",
      use: "Danych Google nie sprzedajemy, nie wykorzystujemy do reklam, profilowania marketingowego ani trenowania modeli. Nie przekazujemy ich innym podmiotom poza dostawcami niezbędnymi do działania usługi, przypadkami wyraźnie zainicjowanymi przez użytkownika i obowiązkami prawnymi.",
    },
    providers: {
      heading: "5. Dostawcy i udostępnianie",
      infrastructure: "Cloudflare zapewnia hosting aplikacji, bazę danych D1, magazyn plików R2, wysyłkę wiadomości systemowych, zabezpieczenia i logi techniczne. Google Cloud zapewnia w UE wydzielone zasoby obliczeniowe, prywatną sieć i techniczny magazyn potrzebny do działania samodzielnie utrzymywanej usługi AI AzylGo oraz działa w tym zakresie jako podmiot przetwarzający. Usługa AI jest dostępna wyłącznie przez prywatną sieć i prywatne powiązanie usług. Jest to odrębne od opcjonalnego logowania Google: Google działa jako dostawca tożsamości tylko wtedy, gdy użytkownik wybierze ten sposób logowania.",
      sharing: "Dokumenty mogą zostać udostępnione uprawnionemu profilowi lub organizacji tylko przez funkcję dostępu uruchomioną przez użytkownika. Dostawcy mogą przetwarzać dane poza Europejskim Obszarem Gospodarczym na podstawie stosowanych przez nich mechanizmów ochrony danych.",
    },
    artificialIntelligence: {
      heading: "6. AI i decyzje",
      processing: "Analiza dokumentu rozpoczyna się dopiero po świadomym działaniu użytkownika. Plik jest szyfrowany przed przekazaniem prywatną siecią do własnej usługi AI AzylGo w UE; nie korzystamy z hostowanego modelu ani zewnętrznego zastępstwa. Dane sprawy nie służą do trenowania modeli. Wynik jest zawsze roboczy i wymaga sprawdzenia przez człowieka. Automatyczny odczyt obsługuje obecnie JPG, PNG i WEBP; pliki PDF pozostają bezpiecznie zapisane i wymagają sprawdzenia ręcznego.",
      limitations: "OCR i AI mogą się mylić. AzylGo nie podejmuje wyłącznie zautomatyzowanych decyzji wywołujących skutki prawne i nie zastępuje sprawdzenia oryginalnego dokumentu ani porady uprawnionej osoby.",
    },
    retention: {
      heading: "7. Okres przechowywania i usunięcie",
      activeAccount: "Dane aktywnego konta przechowujemy do czasu usunięcia przez użytkownika, zamknięcia odpowiedniego procesu albo utraty celu przetwarzania. Sesje, linki weryfikacyjne i reset hasła wygasają zgodnie z ustawieniami bezpieczeństwa; samo wygaśnięcie nie zawsze oznacza natychmiastowe fizyczne usunięcie rekordu.",
      deletion: "Po przyjęciu samoobsługowego żądania dostęp kończy się natychmiast. Rozpoczynamy usuwanie danych konta i bieżącego formularza objętych samoobsługą, ale obecnie nie gwarantujemy stałego terminu ich fizycznego usunięcia ze wszystkich systemów. Jeżeli konto jest powiązane z pracą, uprawnieniami albo zapisami, których nie można bezpiecznie usunąć automatycznie, samoobsługa zatrzyma się; wtedy napisz na {privacyEmail}. Pozbawiony treści i danych identyfikacyjnych zapis zdarzenia usunięcia może pozostać w celu ochrony usługi i wykazania wykonania żądania. Logi techniczne i kopie dostawcy są przechowywane przez okres wynikający z jego ustawień, celów bezpieczeństwa i obowiązków prawnych.",
    },
    cookiesAndSecurity: {
      heading: "8. Pliki cookie i bezpieczeństwo",
      body: "Używamy wyłącznie plików cookie niezbędnych do sesji, ochrony logowania OAuth, zapamiętania języka i zapobiegania nadużyciom. Nie używamy reklamowych plików cookie ani zewnętrznej analityki marketingowej. Stosujemy szyfrowane połączenia, ograniczenia dostępu, kontrolę sesji i szyfrowanie wybranych danych wrażliwych.",
    },
    rights: {
      heading: "9. Twoje prawa",
      body: "Możesz żądać dostępu, kopii, sprostowania, usunięcia, ograniczenia przetwarzania, przeniesienia danych lub wnieść sprzeciw — zależnie od podstawy i okoliczności. Żądanie usunięcia konta można rozpocząć w jego ustawieniach; jeżeli bezpieczna samoobsługa nie obejmuje powiązanych danych, a także w pozostałych sprawach, napisz na {privacyEmail}. Możesz także złożyć skargę do Prezesa Urzędu Ochrony Danych Osobowych przez {uodo}.",
    },
    changes: {
      heading: "10. Zmiany polityki",
      body: "Zmienimy tę stronę, gdy zmieni się sposób działania AzylGo, dostawca lub zakres danych. Nowa data obowiązywania będzie widoczna na początku polityki.",
    },
  },
} as const;

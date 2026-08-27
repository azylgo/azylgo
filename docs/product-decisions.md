# AzylGo — zatwierdzone decyzje produktowe

Ten dokument zapisuje decyzje, które mają pozostać niezmienne między kolejnymi
wersjami portalu. Opis jest celowo konkretny: służy jako wymaganie dla kodu,
testów i przyszłych wersji językowych.

## Dostęp i konta

- Rejestracja jest publiczna. Nie ma flagi zamkniętej bety, allowlisty ani kodów
  zaproszeń wymaganych do utworzenia konta.
- `azylgo.pl` jest jedynym kanonicznym originem strony publicznej, konta i
  uwierzytelniania. `www.azylgo.pl` oraz `app.azylgo.pl` są wyłącznie aliasami
  przekierowującymi kodem `308` do `https://azylgo.pl` z zachowaniem ścieżki i
  query;
  `admin.azylgo.pl` nie jest podłączony w v1. Publiczna strona jest
  informacyjna i może udostępniać podstawową pomoc praktyczną lub ratunkową bez
  rozpoczynania sprawy. Navigator i wszystkie funkcje sprawy wymagają rejestracji
  albo logowania. Dane osoby, zapis sprawy, dokumenty, terminy i procesy trwałe
  są dostępne wyłącznie po zalogowaniu.
- System ma jeden mechanizm logowania dostępny wyłącznie na kanonicznym originie.
  Rejestracja i logowanie zbierają wyłącznie dane uwierzytelniające. Po
  potwierdzeniu adresu e-mail, przed właściwym onboardingiem, użytkownik wybiera
  jeden sposób korzystania: „prowadzę swoją sprawę” albo „pomagam innym”. Wybór
  własnej sprawy prowadzi do obowiązkowego Intake R1; wybór pomocy prowadzi do
  przestrzeni konta osoby pomagającej.
- Konto osoby prowadzącej własną sprawę ma dokładnie jeden profil osoby. Nie może
  tworzyć ani otwierać profili innych ludzi, również przez bezpośrednie wywołanie
  API.
- Sytuację osoby opisują dwie niezależne osie: aktualne miejsce pobytu
  (`detencja` albo `na wolności`) oraz status ochrony międzynarodowej
  (`w procedurze`, `poza procedurą` albo `nie wiem`). Detencja nie jest etapem
  procedury, a brak wiedzy o procedurze nie oznacza odpowiedzi „poza procedurą”.
- Każda zmiana tych dwóch osi jest zapisywana w historii. Wyjście z detencji nie
  może automatycznie zamknąć procedury, a przyjęcie wniosku nie może automatycznie
  zmienić miejsca pobytu.
- Na kroku wyboru sposobu korzystania po weryfikacji e-maila krewny, znajomy,
  wolontariusz, pełnomocnik i prawnik wybierają jeden wspólny tryb: „pomagam
  innym”. Następne pytanie pozwala opisać rolę prostymi słowami: prawnik,
  pełnomocnik albo osoba pomagająca bez pełnomocnictwa. Zakres rzeczywistych
  uprawnień nadal wynika wyłącznie z dostępu do konkretnego profilu albo
  członkostwa w organizacji.
- Konto, profil osoby oraz profil pełnomocnika są trzema odrębnymi bytami.
- Pełnomocnika można powiązać z profilem osoby za pomocą trudnego do odgadnięcia
  account code. Sam kod nie daje dostępu. Aktywacja wymaga przesłania podpisanego,
  sfotografowanego albo zeskanowanego upoważnienia.
- Dostęp przypisany do adresu e-mail może działać dopiero po zweryfikowaniu tego
  adresu przez system. Samo wpisanie cudzego adresu przy rejestracji nie może dać
  dostępu do profilu.
- Duplikatów profili osoby nie łączymy automatycznie. Przyszły panel administratora
  ma otrzymać kontrolowaną funkcję scalania z historią operacji.

## Wspólny komputer i język

- Przy pierwszej wizycie pokazujemy pełnoekranowy wybór języka. Nazwy języków są
  zapisane we własnych alfabetach użytkowników. Język przeglądarki jest jedynie
  podpowiedzią, nie automatyczną decyzją.
- Na osobistym urządzeniu wybrany język jest zapisywany w koncie użytkownika.
- Aplikacja oferuje jawny tryb wspólnego komputera. Sam komputer stacjonarny ani
  polski lub angielski język systemu nie są dowodem, że urządzenie znajduje się w
  detencji.
- W trybie wspólnego komputera dokładnie po 60 sekundach braku aktywności system
  wykonuje pełne wylogowanie — nie blokadę ekranu.
- Pełne wylogowanie unieważnia sesję po stronie serwera oraz usuwa z urządzenia
  cookie sesyjne, dane `localStorage`, dane `sessionStorage`, bufor formularzy i
  zapamiętany język.
- Po wylogowaniu pojawia się od nowa pełnoekranowy wybór języka. Dostęp do sprawy
  wymaga ponownego logowania.
- Roboczy formularz może być automatycznie zapisany po stronie serwera przed
  wylogowaniem, ale po wylogowaniu nie wolno ujawnić jego treści następnej osobie.
- Każda aktywność użytkownika odnawia licznik 60 sekund. Odliczanie działa również
  po zmianie karty i nie może zależeć wyłącznie od widocznego timera w interfejsie.

## Języki

- Krytyczne publiczne i kontowe przepływy v1 obsługują 13 zatwierdzonych
  lokalizacji. Żaden z tych przepływów nie może wracać do wariantu wyłącznie
  polskiego ani mieszać języków na jednym ekranie.
- W wersji językowej wszystkie teksty interfejsu, komunikaty błędów, etykiety,
  instrukcje i treści procesów muszą korzystać z kluczy tłumaczeń. Dodanie języka
  nie może wymagać zmiany logiki aplikacji.

## Pierwsze rozpoznanie problemów

### Navigator po zalogowaniu i publiczna pomoc podstawowa

- Publiczna strona nie uruchamia Navigatora, nie zbiera odpowiedzi dotyczących
  sprawy, nie przyjmuje nagrań ani dokumentów i nie rozpoczyna pracy nad sprawą.
  Może bez konta pokazać podstawowe informacje ratunkowe i praktyczne oraz
  wyjaśnić, do czego służy konto.
- Po rejestracji albo zalogowaniu, przed zwykłym wyborem problemu, Navigator
  zawsze pyta o bezpośrednie zagrożenie,
  możliwą szybką deportację lub przewiezienie, pilny albo nieznany termin,
  bezpieczny nocleg oraz leki, jedzenie i bezpieczny transport na najbliższe 24
  godziny.
- Sam krok orientacyjny Navigatora nie przyjmuje imienia, numeru sprawy, tekstu
  swobodnego ani dokumentów. Nie zapisuje odpowiedzi na serwerze, w cookies,
  `localStorage`, `sessionStorage` ani w adresie URL. Odświeżenie lub zamknięcie
  strony usuwa jego stan.
- Odpowiedź wskazująca bezpośrednie zagrożenie natychmiast przerywa pytania i
  pokazuje jeden pierwszy krok. Niepewność dotycząca deportacji, terminu, noclegu
  albo podstawowych środków nie jest automatycznie uznawana za brak ryzyka.
- Navigator nie importuje po cichu odpowiedzi do sprawy. Zapis sprawy,
  dokumentów, terminów, wywiadu lub pracy nad pismem wymaga osobnego,
  świadomego kroku w chronionej przestrzeni konta.
- Każdy komunikat prawny lub bezpieczeństwa wskazuje oficjalne źródło i datę jego
  ostatniego sprawdzenia. Navigator nie oblicza terminu prawnego, nie zastępuje
  prawnika, lekarza ani służb ratunkowych i nie gwarantuje wyniku.

- Po ustawieniu miejsca pobytu i statusu procedury użytkownik przechodzi przez
  pogrupowane pierwsze rozpoznanie. Problemy są pokazane w czterech blokach:
  pilne ryzyka, procedura i dokumenty, codzienne potrzeby oraz pomoc praktyczna.
- Jedno rozpoznanie może zawierać wiele problemów. Każdy problem tworzy osobną,
  powiązaną sprawę z własnym priorytetem, dokumentami i zadaniami. Nie tworzymy
  jednej ogólnej sprawy, w której giną terminy i odpowiedzialność.
- Priorytetu nie wybiera użytkownik. Ustala go serwer na podstawie rodzaju
  problemu, kontekstu osoby i znanego terminu. Interfejs nie może obniżyć pilności
  ustalonej przez reguły bezpieczeństwa.
- Ponowne zgłoszenie tego samego problemu do już otwartej sprawy nie tworzy
  duplikatu. System dopisuje zdarzenie do istniejącej sprawy i może podwyższyć jej
  priorytet. Nową sprawę wolno utworzyć po zamknięciu albo archiwizacji poprzedniej.
- Problemy dostępne wyłącznie w detencji są pokazywane tylko wtedy, gdy profil ma
  aktualne miejsce pobytu ustawione na detencję. Walidacja tego ograniczenia działa
  również po stronie serwera.

## Wywiad w sprawie

- Każda karta sprawy może mieć jeden trwały wywiad roboczy. Jego szablon wynika z
  rodzaju problemu, typu sprawy, miejsca pobytu i statusu procedury. Użytkownik nie
  wybiera ręcznie „łatwiejszej” ankiety.
- Wywiad składa się z krótkich bloków. Można zapisać niepełny blok, przerwać pracę i
  wrócić do ostatniego miejsca. Odpowiedzi są przechowywane w D1, a nie w pamięci
  przeglądarki.
- Pytania zależne pojawiają się dopiero po odpowiedzi, która czyni je istotnymi.
  Klucze pytań i odpowiedzi są stabilne, a teksty interfejsu pozostają w słowniku
  językowym, aby późniejsze dodanie języka nie zmieniało logiki ani danych.
- Odpowiedź wskazująca bezpośrednie zagrożenie może wyłącznie podwyższyć priorytet
  sprawy do krytycznego. Nigdy nie obniża priorytetu ustalonego wcześniej.
- Zakończenie wywiadu wymaga odpowiedzi na wszystkie widoczne pytania wymagane.
  Wynik pokazuje uporządkowane fakty, braki i następne kroki, ale nie udaje opinii
  prawnej, decyzji urzędu ani gwarancji wyniku. Terminy i znaczenie prawne sprawdza
  człowiek.

## Plan pracy z wywiadu

- Zakończony wywiad tworzy w tej samej sprawie zadania i checklistę dokumentów
  dobrane do typu problemu oraz odpowiedzi.
- Każda automatyczna pozycja ma stabilny klucz niezależny od języka interfejsu;
  widoczna polska treść pochodzi ze słownika tłumaczeń.
- Synchronizacja jest idempotentna: ponowne zakończenie lub poprawienie wywiadu nie
  tworzy duplikatów. System rozpoznaje również istniejące zadanie o tej samej treści.
- Zmiana odpowiedzi może dodać nowe pozycje, ale nie usuwa i nie otwiera ponownie
  wykonanych zadań ani zebranych dokumentów.
- Daty z odpowiedzi mogą ustawić roboczy termin zadania, lecz zawsze pozostają
  oznaczone jako wymagające sprawdzenia w dokumencie źródłowym.
- Utworzenie planu zapisuje jedno zdarzenie systemowe i liczby dodanych pozycji w
  audycie zamiast zaśmiecać chronologię osobnym wpisem dla każdego elementu.

## Potwierdzone terminy i przypomnienia

- Data wpisana w pierwszym rozpoznaniu, wywiadzie albo zwykłej edycji sprawy jest
  datą roboczą. Nie uruchamia odliczania i nie jest prezentowana jako potwierdzony
  termin prawny.
- Odliczanie wymaga osobnej, świadomej czynności: wskazania daty, rodzaju źródła,
  opisania podstawy oraz potwierdzenia, że źródło zostało sprawdzone przez człowieka.
- Potwierdzenie zapisuje osobę, czas i źródło w audycie. Zmiana daty lub podstawy
  ponownie oznacza termin jako niepotwierdzony i wyłącza stare aktywne przypomnienia.
- Dla potwierdzonego terminu system tworzy idempotentne przypomnienia 14, 7, 3 i 1
  dzień wcześniej oraz w dniu terminu, o ile dana data kontrolna jeszcze nie minęła.
  Zakończone przypomnienia nie są automatycznie otwierane ponownie.
- Potwierdzony bliski albo przekroczony termin może tylko podwyższyć priorytet
  sprawy. System nigdy nie obniża automatycznie priorytetu ustalonego przez człowieka
  lub wcześniejszą regułę bezpieczeństwa.
- Czerwony stan terminu jest używany wyłącznie dla potwierdzonej daty, gdy pozostały
  najwyżej dwa dni albo termin minął. Niepotwierdzona data ma stan ostrzegawczy bez
  liczby pozostałych dni.
- Potwierdzenie w AzylGo pozostaje roboczym mechanizmem organizacji sprawy, a nie
  opinią prawną. Interfejs stale przypomina o fikcji doręczenia, błędnym pouczeniu,
  pełnomocniku, świętach i szczególnych zasadach proceduralnych.

## Powiadomienia i dzienna kolejka

- Wbudowane centrum powiadomień jest podstawowym kanałem operacyjnym. Nie obiecujemy
  wysyłki e-mail ani push, dopóki nie istnieje skonfigurowany dostawca, jawna zgoda
  użytkownika i możliwość wycofania tej zgody.
- Powiadomienie przechowuje stabilny rodzaj zdarzenia i powiązania z kontem,
  profilem oraz sprawą. Nie zapisuje przetłumaczonego tytułu osoby ani sprawy;
  aktualna treść jest pobierana dopiero po ponownym sprawdzeniu dostępu.
- Po odebraniu dostępu do profilu dawne powiadomienie nie może ujawnić nazwy osoby,
  tytułu sprawy ani terminu. Zapytanie skrzynki obejmuje wyłącznie sprawy nadal
  dostępne dla zalogowanego konta.
- Dla zaległych zadań i aktywnych przypomnień powstaje najwyżej jedno powiadomienie
  dziennie na konto i sprawę. Roboczy, niepotwierdzony termin ma jedno trwałe
  powiadomienie dla danej daty. Powtórne otwarcie panelu nie tworzy duplikatów.
- Oznaczenie jako przeczytane nie usuwa powiadomienia i nie zmienia zadania,
  przypomnienia ani terminu źródłowego.
- Dzienna kolejka dzieli aktualne sprawy na: dzisiaj i zaległe, najbliższe siedem
  dni, terminy robocze do sprawdzenia oraz pozostałe otwarte sprawy. Liczbę dni
  pokazujemy wyłącznie dla terminu potwierdzonego; zadania mają osobną datę pracy.
- Przyszłe kanały wysyłki mają korzystać z tych samych stabilnych zdarzeń i zasad
  idempotencji. Dodanie kanału nie może zmienić logiki spraw ani tłumaczeń.

## Zespoły i organizacje

- Konto pozostaje kontem osoby pomagającej. Nie tworzymy osobnych rodzajów kont dla
  wolontariusza, prawnika, pracownika fundacji ani członka rodziny.
- Zespół może oznaczać inicjatywę społeczną, fundację, organizację pozarządową,
  kancelarię albo inną grupę. Rodzaj zespołu opisuje przestrzeń pracy, a nie zakres
  praw użytkownika.
- Osobę dodaje się do zespołu przez jej trudny do odgadnięcia Account Code. System
  nie ujawnia innym członkom pełnych kodów ani adresów e-mail.
- Właściciel może dodawać administratorów i osoby pomagające. Administrator może
  dodawać i usuwać wyłącznie osoby pomagające. Osoba pomagająca nie zarządza
  członkostwem. Właściciela nie można usunąć zwykłą operacją członkostwa.
- Organizacja nie widzi wszystkich profili. Każdy profil wymaga odrębnego,
  aktywnego powiązania z konkretnym zespołem.
- Profil może powiązać z zespołem wyłącznie jego twórca, który jest aktywnym
  członkiem tego zespołu. Osobisty dostęp przez e-mail lub pełnomocnictwo nie może
  zostać po cichu rozszerzony na całą organizację.
- Właściciel i administrator mogą odłączyć każdy profil od zespołu. Osoba
  pomagająca może odłączyć tylko profil dodany przez siebie.
- Dostęp zespołowy pozwala pracować ze sprawą, dokumentami, wywiadem, zadaniami i
  terminami, ale nie pozwala nadawać dalej osobistego dostępu do profilu.
- Usunięcie członka albo odłączenie profilu natychmiast wyklucza dane z panelu,
  karty sprawy, dokumentów, kolejki i powiadomień. Stare wpisy powiadomień nie mogą
  ujawnić treści po odebraniu dostępu.
- Udostępnienie profilu zespołowi jest mechanizmem technicznym. Nie zastępuje
  upoważnienia ani samodzielnie nie tworzy podstawy prawnej do działania w imieniu
  osoby.

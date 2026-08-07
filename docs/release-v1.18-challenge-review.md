# AzylGo v1.18 — challenge review

Status: niezależny przegląd koncepcji przed akceptacją  
Perspektywy: prawna, produktowa, UX, bezpieczeństwo, AI/dane, operacje i koszty

## 1. Wniosek ogólny

Kierunek v1.18 jest prawidłowy, ale tylko pod jednym warunkiem: **release nie może być sprzedany ani zaimplementowany jako „AI ustala status prawny po uploadzie dokumentów”.**

Bezpieczna i wartościowa obietnica brzmi:

> AzylGo zbiera materiał, porządkuje go, pokazuje źródła, rekonstruuje roboczą mapę postępowań i kieruje do właściwego następnego działania. Skutki prawne wysokiego ryzyka zatwierdza człowiek.

Najważniejsza decyzja architektoniczna brzmi więc: najpierw provenance i niepewność, później automatyzacja.

## 2. Perspektywa prawnika

### Co jest mocne

- rozdzielenie kilku równoległych postępowań;
- osobne daty wydania, doręczenia i faktycznego odbioru;
- brak utożsamienia braku dokumentu z brakiem zdarzenia;
- rozróżnienie pierwszego i kolejnego wniosku;
- odmowa/ograniczenie przyjęcia wniosku jako osobny problem;
- wysokie ryzyko kierowane do R3 review;
- dokument i OCR nie stają się automatycznie faktem;
- reguły mają effective dates i źródła.

### Ryzyka prawne

1. **„Ostateczna”, „prawomocna” i „wykonalna” nie są synonimami.** Model i copy muszą je rozdzielać.
2. **Jeden dokument może być później uchylony, zmieniony albo zastąpiony.** Potrzebne relacje proceduralne, nie tylko sortowanie po dacie.
3. **Pouczenie może być błędne albo niepełne.** Nie może być jedynym źródłem reguły.
4. **Doręczenie pełnomocnikowi może mieć znaczenie inne niż odebranie dokumentu przez osobę.** Mandat i service recipient muszą być jawne.
5. **Kolejny wniosek zmienia analizę skutków powrotu i detention.** Nie wolno używać reguły pierwszego wniosku.
6. **Ograniczenie przyjmowania wniosków jest regułą czasową i terytorialną z wyjątkami.** Wymaga wersji i automatycznego expiry.
7. **Pobyt humanitarny i tolerowany nie są „innym typem ochrony międzynarodowej”.** W UI należy pokazać je jako inne postępowania i możliwe wyniki.
8. **Historia ochronna i ocena wiarygodności nie mogą być „dopasowywane” do podstawy prawnej.** Interview engine ma wydobywać fakty, nie optymalizować narrację pod wynik.
9. **Każdy środek zaskarżenia wymaga kontroli adresata, trybu, podpisu, załączników i doręczenia.** Sam deadline nie wystarcza.
10. **Art. 2/3 EKPC, zdrowie, tortury i ryzyko samobójcze wymagają szczególnej eskalacji i minimalizacji danych.**

### Rekomendacja prawna

W v1.18 aktywować automatycznie tylko reguły organizacyjne i kompletnościowe. Reguły wywołujące środek prawny mają tworzyć **action candidate**, nie gotową poradę ani dokument do wysłania.

## 3. Perspektywa produktologa

### Co jest mocne

- usuwa konieczność znajomości prawa przez użytkownika;
- daje wartość nawet przy chaotycznym zestawie dokumentów;
- tworzy wspólny fundament dla wszystkich przyszłych workflow;
- minimalizuje powtarzanie danych;
- kończy się jednym next step;
- pozwala skalować pracę prawnika przez uporządkowanie, nie przez pozorną autonomię AI.

### Ryzyka produktowe

1. **Onboarding może stać się zbyt długi.** „Wszystkie dokumenty” i wiele pytań mogą zatrzymać użytkownika przed pierwszą wartością.
2. **Obowiązkowy upload może wykluczyć osoby bez dokumentów, telefonu albo dobrego internetu.** Musi istnieć ścieżka „nie mam / później / zabrano”.
3. **Użytkownik może oczekiwać natychmiastowej opinii.** Trzeba pokazywać realny stan przetwarzania i czas/warunek review.
4. **Cztery flow mogą eksplodować w dziesiątki ekranów.** Potrzebny jeden state machine i pytania warunkowe, nie cztery kopie formularza.
5. **Gabinet może stać się prawniczym dashboardem.** Osoba ma widzieć prosty status, braki i next step; pełna ontologia jest dla reviewera.
6. **„Dodaj wszystko” może prowadzić do niekontrolowanego kosztu i spamu.** Potrzebne limity, wznowienie, dedupe i jasne wyjaśnienie.
7. **Review bottleneck może zniszczyć obietnicę produktu.** Bez capacity plan status „prawnik sprawdza” stanie się nowym martwym końcem.
8. **Osoba może wracać z nowymi dokumentami stale.** Rekonstrukcja musi być incrementalna i idempotentna.
9. **Jeden profil może dotyczyć rodziny, ale dokumenty różnych osób.** Trzeba zaprojektować relację dokument–osoba, zanim AI zacznie łączyć akta.
10. **Nie każdy problem wymaga pełnej rekonstrukcji.** Rutynowy formularz zmiany adresu nie powinien czekać na cały engine.

### Rekomendacja produktowa

Wydanie powinno obejmować rozpoznanie wszystkich czterech flow, ale różny poziom automatyzacji:

- wszystkie flow: onboarding, dokumenty, mapa robocza i next step;
- niskie ryzyko: automatyczne task/checklist candidates;
- wysokie ryzyko: obowiązkowy review przed komunikatem o skutku prawnym;
- prosty formularz jednorazowy pozostaje dostępny bez pełnej rekonstrukcji, jeśli nie wymaga trwałego case management.

## 4. Perspektywa UX i dostępności

### Ryzyka

- niski poziom czytania i rozumienia tekstu;
- wspólny komputer w detention;
- słabe łącze i zamykanie przeglądarki;
- fotografie robione szybko, źle oświetlone lub niepełne;
- długie nazwy prawne w tłumaczeniu;
- użytkownik może nie wiedzieć, że dokument ma drugą stronę;
- pytanie o prawnika może być niezrozumiałe, gdy pomagała „kobieta z fundacji”;
- pytanie o pieniądze może być niezrozumiałe przy terminie „świadczenie”.

### Odpowiedzi projektowe

- jedno pytanie na ekran;
- prosty język i opcja odsłuchania w przyszłym release;
- ilustracja pokazująca całą kartę / obie strony, bez prawdziwych danych;
- autosave po każdym kroku;
- upload partiami;
- duże targety i widoczny focus;
- jawne `Nie wiem`;
- pole „Napisz wszystko, co wiesz”;
- status z tekstem, nie kolorem;
- preview dokumentu ukryte domyślnie na shared device;
- komunikat: zapisano ≠ przeanalizowano ≠ sprawdzono ≠ wysłano;
- możliwość późniejszej poprawy bez restartu.

## 5. Perspektywa bezpieczeństwa i prywatności

### Największe ryzyka

1. Upload jest wejściem dla złośliwych plików.
2. OCR/konwersja może być podatna na RCE, zip bombs i resource exhaustion.
3. Dokument może zawierać prompt injection.
4. EXIF fotografii może ujawnić lokalizację i urządzenie.
5. Globalny dashboard lub powiadomienie może ujawnić nazwę sprawy/dokumentu.
6. Błąd IDOR może odsłonić całe dossier.
7. Helper lub były pracownik organizacji może zachować dostęp po odwołaniu.
8. Model zewnętrzny może otrzymać dane, których nie powinien przetwarzać.
9. Retencja niedokończonego uploadu może tworzyć „sieroty” z bardzo wrażliwymi danymi.
10. Reviewer może pobrać dane masowo.

### Minimalne zabezpieczenia przed pilotem

- content sniffing, allowlist i limit;
- quarantine i malware scan;
- izolowana konwersja/OCR z resource limits;
- immutable originals;
- stripping lub kontrolowane przechowywanie EXIF;
- prompt input jako untrusted source;
- server-side authorization na każdym asset/bundle/result;
- negative authorization tests;
- rate limits i cost limits;
- revocation checked on every read, nie tylko przy tworzeniu notification;
- audit bulk access/download;
- jawna polityka data processorów AI/OCR;
- retencja i deletion worker;
- brak surowych treści w logach i telemetry;
- independent test przed realnymi aktami detention.

### Rekomendacja bezpieczeństwa

Bulk upload i reconstruction nie powinny być publiczne ani dostępne w guest mode. Najpierw konto, właściwy profil i server-side session. Nawet po rejestracji upload musi być profile-scoped, a nie account-wide.

## 6. Perspektywa AI i danych

### Ryzyka

- model zbyt pewnie klasyfikuje podobne decyzje;
- OCR myli nazwiska, numery i daty;
- model łączy dokumenty dwóch osób;
- system nie wykrywa brakującej strony;
- stale zmieniający się model daje inne wyniki dla tego samego dokumentu;
- korekty prawników są niespójne;
- false negatives w detention są bardziej szkodliwe niż dodatkowe review;
- 3 GB akt nie jest automatycznie dobrym datasetem: zawiera duplikaty, dane osobowe, różne etapy i selection bias.

### Odpowiedź

- versioned extraction schema, prompt, provider i model;
- field-level confidence i source span;
- deterministic rules oddzielone od model inference;
- golden synthetic corpus i osobny legally reviewed corpus;
- sampling negatywnych przypadków, nie tylko eskalacji;
- reviewer correction taxonomy;
- brak treningu na realnych aktach bez osobnego projektu privacy/legal;
- możliwość ponownego przetworzenia wyłącznie jawnie i z wersją;
- mierzenie precision/recall per document type i per risk flag;
- dla R3 preferować recall i human review, ale monitorować overload.

## 7. Perspektywa operacyjna

### Pytania, których nie rozwiązuje kod

- kto odpowiada na R3 w nocy/weekend;
- ile spraw reviewer może zatwierdzić dziennie;
- co pokazujemy, gdy nie ma prawnika ani miejsca w hostelu;
- jaki jest oczekiwany czas review;
- kto poprawia złą klasyfikację;
- kto aktualizuje źródła i przepisy;
- kto reaguje na malware lub wyciek;
- jak osoba zgłasza, że system się myli;
- jak obsłużyć pilny telefon z detention przy braku pełnego profilu.

### Rekomendacja

Nie uruchamiać statusu „przekazano prawnikowi”, jeśli nie istnieje realna kolejka, owner i oczekiwany response model. Produkt ma mówić prawdę: `Oczekuje na sprawdzenie`, `Przydzielono`, `Prawnik rozpoczął`, `Potrzebujemy jeszcze...`.

## 8. Perspektywa kosztowa i infrastrukturalna

### Źródła kosztu

- R2 originals i previews;
- OCR każdej strony;
- LLM extraction i reconstruction;
- retry przy słabym łączu;
- duplikaty;
- malware scanning;
- backup i restore;
- praca reviewera;
- retencja niedokończonych sesji.

### Kontrole

- hash/dedupe przed ponowną analizą;
- per-session i per-profile limits;
- tiered processing: OCR → heurystyka → LLM tylko gdy potrzebny;
- cache wyniku według asset hash + model/schema version;
- queue z backpressure;
- cost record per operation bez treści;
- retention classes;
- admin cost dashboard;
- manual reprocess, nie automatyczna pętla bez limitu.

## 9. Alternatywy rozważone i odrzucone

### A. Dłuższa ankieta zamiast dokumentów

Odrzucona jako główny model. Osoba często nie zna statusu, terminologii ani znaczenia dokumentów. Ankieta pozostaje źródłem deklaracji, nie pełnym obrazem sprawy.

### B. Dokumenty dopiero po utworzeniu konkretnej sprawy

Odrzucone. Żeby wybrać sprawę, często trzeba najpierw zobaczyć dokumenty.

### C. Jeden „status prawny” profilu

Odrzucone. Postępowania są równoległe i zmieniają się niezależnie.

### D. AI samodzielnie wybiera workflow

Odrzucone dla wysokiego ryzyka. AI proponuje, reguły ograniczają, człowiek zatwierdza.

### E. Wszystko obowiązkowe przed wejściem do gabinetu

Odrzucone. Obowiązkowe jest minimum sytuacyjne; dokumenty można zapisywać partiami, a brak dokumentów nie blokuje dostępu do pilnego działania.

### F. Najpierw pełny automatyczny rule engine

Odrzucone. Bez provenance i review reguły operują na niepewnych danych.

## 10. Rekomendowany kształt finalny

### Funkcjonalnie w v1.18

- wszystkie cztery flow rozpoznawane;
- obowiązkowe minimum sytuacyjne;
- profile-level bulk upload;
- bundles i kompletność;
- robocza mapa równoległych postępowań;
- provenance/confidence;
- R1–R3 review;
- jeden next action;
- prosty gabinet osoby;
- profesjonalny review view.

### Automatyzacja w v1.18

- wysoka dla zapisu, OCR, grupowania, kompletności i pytań o braki;
- średnia dla kandydatów statusu i postępowania;
- niska dla terminów, detention, return, kolejnych wniosków i środków prawnych;
- zero automatycznej wysyłki i zero gwarancji wyniku.

### Pilot

Rekomenduję:

1. uruchomić wszystkie flow na staging;
2. pilotować w pierwszej kolejności Flow C oraz część Flow B z obowiązkowym review każdej klasyfikacji;
3. Flow A, return i R3 udostępnić tylko przy zapewnionej kolejce prawników i procedurze pilnej reakcji;
4. po kilku iteracjach na syntetycznych i kontrolowanych realnych aktach zwiększać automatyzację wyłącznie dla reguł o zmierzonej jakości.

## 11. Finalne decyzje wymagające Product Ownera

1. Czy zgadzasz się, że wszystkie flow są w produkcie v1.18, ale automatyzacja i kolejność pilota są różne?
2. Czy ID jest „silnie zalecane”, a nie bezwzględnie obowiązkowe?
3. Czy review R3 może wykonywać wyłącznie prawnik?
4. Czy Flow A może wejść do użytkowego pilota dopiero po przygotowaniu dyżuru/odpowiedzialności?
5. Czy proste formularze, np. zmiana adresu, pozostają możliwe bez pełnej rekonstrukcji całego dossier?
6. Jaka jest retencja niedokończonej sesji: propozycja 7 dni, potem automatyczne usunięcie z ostrzeżeniem przed końcem?
7. Czy pierwszy limit sesji wynosi 100 plików i 500 MB, przy 12 MB na plik, czy wybieramy inny próg?
8. Czy pobyt humanitarny/tolerowany jest w v1.18 tylko candidate + R3 review?
9. Kto jest ownerem aktualizacji legal rule registry?
10. Czy pierwsza implementacja ma powstać jako seria draft PR-ów na jednej release branch, czy osobne małe PR-y per slice?

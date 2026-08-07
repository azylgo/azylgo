# AzylGo v1.18 — onboarding sytuacji i rekonstrukcja sprawy

Status: **koncepcja do zatwierdzenia przez Product Ownera**  
Data opracowania: 7 sierpnia 2026  
Punkt wyjścia: `main` po v1.17.5  
Implementacja: **nie rozpoczęta; ten dokument poprzedza kod**

## 1. Decyzja produktowa

v1.18 nie jest kolejną ankietą profilową. Jest pierwszym etapem budowania rzeczywistego obrazu sprawy osoby.

Po rejestracji AzylGo ma:

1. ustalić minimalny kontekst bezpieczeństwa i pobytu;
2. zebrać dostępne dokumenty bez wymagania, aby osoba znała ich nazwy;
3. rozdzielić deklaracje osoby, treść dokumentów, wynik OCR/AI i fakty potwierdzone przez człowieka;
4. zrekonstruować roboczą mapę równoległych postępowań;
5. wskazać braki i konflikty;
6. zaproponować jeden następny bezpieczny krok;
7. przekazać wysokoryzykowną klasyfikację do zatwierdzenia prawnika lub uprawnionego administratora.

Główna obietnica dla osoby:

> Nie musisz wiedzieć, jak nazywa się Twoje postępowanie. Dodaj to, co masz. Pokażemy, co już wiemy, czego brakuje i co zrobić teraz.

Główna obietnica dla prawnika:

> Otrzymujesz uporządkowaną mapę postępowań, dokumentów, zdarzeń, braków i proponowanych działań — z widocznym źródłem każdego ustalenia.

## 2. Dlaczego v1.18 jest potrzebne

Aktualny portal ma wartościowe elementy: role kont, profile osób, dwa konteksty (`currentLocation`, `protectionStatus`), intake problemów, sprawy, zadania, terminy, dokumenty, OCR/AI i human review.

Obecny model ma jednak ograniczenia istotne prawnie i produktowo:

- interfejs wymusza odpowiedź binarną „na wolności / w detencji” oraz „w procedurze / poza procedurą”, mimo że baza częściowo zna stan `unknown`;
- użytkownik jest kierowany do workflow na podstawie własnej deklaracji, zanim system zobaczy dokumenty;
- dokument można obecnie dodać dopiero do istniejącej sprawy i trzeba wcześniej wybrać kategorię;
- upload obsługuje jeden plik do 12 MB, a realny materiał może obejmować dziesiątki zdjęć w przypadkowej kolejności;
- analiza działa na pojedynczym pliku, nie rekonstruuje wielostronicowego pakietu ani kilku równoległych postępowań;
- pojedyncze pola profilu nie wystarczą do opisania jednoczesnej ochrony, detencji, powrotu, Dublin, postępowań sądowych i kolejnego wniosku;
- brakuje formalnej warstwy provenance: użytkownik powiedział / OCR odczytał / dokument potwierdza / prawnik zatwierdził;
- brakuje kolejki administracyjnej do potwierdzania albo korygowania propozycji systemu;
- nie istnieje jeszcze robocza mapa procedur, na której można później uruchamiać reguły prawne.

## 3. Granica konta

### 3.1 Osoba prowadząca własną sprawę

Przechodzi obowiązkowy onboarding v1.18 przed wejściem do zwykłego gabinetu. Nie pytamy ponownie o:

- język wybrany przed lub przy rejestracji;
- imię i nazwisko podane przy rejestracji;
- adres e-mail i dane logowania.

Każdą odpowiedź można później poprawić. Poprawienie odpowiedzi nie usuwa historii.

### 3.2 Osoba pomagająca innym

Nie przechodzi pytań o własną ochronę, detention, ośrodek ani świadczenia. Pozostaje w osobnym onboardingowym kierunku dla:

- prawnika;
- pełnomocnika;
- pracownika fundacji lub organizacji;
- wolontariusza, krewnego albo innej osoby pomagającej bez pełnomocnictwa.

v1.18 nie zmienia zasad dostępu do cudzej sprawy. Sama deklaracja roli nie daje dostępu.

## 4. Zasady nadrzędne

1. **`Nie wiem` jest prawidłową odpowiedzią.** Nie jest mapowane na „nie”.
2. **Dokument nie jest tym samym co fakt.** Dokument może być stary, niepełny, dotyczyć innej osoby albo być później uchylony.
3. **OCR/AI nie jest źródłem prawdy.** Jest propozycją ekstrakcji i klasyfikacji.
4. **Jedna osoba może mieć wiele równoległych postępowań.** Nie sprowadzamy ich do jednego statusu.
5. **Data dokumentu, data doręczenia i data faktycznego zapoznania się są odrębnymi zdarzeniami.**
6. **Brak dokumentu nie oznacza braku zdarzenia.** System pyta i oznacza niepewność.
7. **Konflikt źródeł zwiększa potrzebę weryfikacji.** Nie jest automatycznie rozstrzygany przez model.
8. **Wysokie ryzyko nie może być obniżone przez niepełną odpowiedź.**
9. **Wynik systemu jest roboczy do czasu zatwierdzenia.**
10. **Każdy ekran ma jedno dominujące działanie.**
11. **Nie obiecujemy ochrony, zwolnienia ani wygranej.** Produkt pomaga wykorzystać dostępne środki i przygotować sprawę.
12. **Treści prawne mają źródło, datę sprawdzenia, zakres obowiązywania i właściciela przeglądu.**

## 5. Model sytuacji osoby

Dwie istniejące osie pozostają, ale przestają być całym modelem:

### Oś A — aktualne miejsce pobytu

- w detencji / strzeżonym ośrodku;
- na wolności;
- nie wiem / wymaga ustalenia.

„Niedawno zwolniony” nie jest trzecim miejscem pobytu. Jest zdarzeniem i aktywnym kontekstem ryzyka nakładanym na stan „na wolności”.

### Oś B — relacja z procedurą ochrony

- wniosek przyjęty — procedura trwa albo jej etap jest do ustalenia;
- zamiar złożenia zgłoszony, ale wniosek nie został przyjęty;
- wniosek nie był składany;
- procedura zakończona / umorzona / pozostawiona bez rozpoznania / inny stan końcowy;
- nie wiem.

### Oś C — miejsce zamieszkania na wolności

- otwarty ośrodek;
- poza ośrodkiem: mieszkanie, pokój, hostel, zakwaterowanie pracodawcy lub inne;
- brak stałego miejsca;
- nie wiem.

### Oś D — równoległe postępowania

Robocza mapa może zawierać jednocześnie:

- ochronę międzynarodową — pierwszy wniosek;
- ochronę międzynarodową — kolejny wniosek;
- odmowę przyjęcia / ograniczenie możliwości złożenia wniosku;
- postępowanie powrotowe;
- detencję i jej kolejne przedłużenia;
- Dublin;
- postępowanie przed Radą do Spraw Uchodźców;
- WSA / NSA;
- zgodę na pobyt ze względów humanitarnych;
- zgodę na pobyt tolerowany;
- inne postępowanie administracyjne albo sądowe.

## 6. Kolejność onboardingowa

### Ekran 0 — wyjaśnienie

> Zadam kilka krótkich pytań, a potem poprosimy o dokumenty. Nie musisz znać nazw procedur. Wszystko można później poprawić.

Działanie: `Zacznij`.

### Ekran 1 — bezpośrednie ryzyko

Krótki interruption screen przed zwykłym onboardingiem:

- czy grozi przewiezienie lub deportacja w najbliższym czasie;
- czy istnieje pilny lub nieznany termin;
- czy osoba ma dostęp do koniecznych leków i bezpiecznego kontaktu;
- po zwolnieniu: nocleg, transport i podstawowe środki na dziś.

Odpowiedź wysokiego ryzyka nie kończy zbierania sprawy, ale natychmiast tworzy alert oraz kolejkę review. Najpierw pokazujemy bezpieczne działanie, potem wracamy do onboardingowego minimum.

### Ekran 2 — gdzie jesteś teraz

- Jestem w strzeżonym ośrodku / detention.
- Jestem na wolności.
- Nie wiem, jak to określić.

### Ekran 3 — co stało się z wnioskiem o ochronę

- Mój wniosek został przyjęty.
- Powiedziałem, że chcę ochrony, ale wniosku nie przyjęto.
- Nie składałem wniosku.
- Nie wiem.

Język prosty. Termin urzędowy pokazujemy tylko jako wyjaśnienie.

### Ekran 4 — etap ochrony, jeśli użytkownik go zna

- czekam na wywiad;
- wywiad już był, czekam na decyzję;
- otrzymałem decyzję pozytywną;
- otrzymałem decyzję negatywną;
- złożono odwołanie do Rady do Spraw Uchodźców;
- sprawa jest w sądzie administracyjnym;
- chodzi o kolejny wniosek;
- postępowanie zakończono lub umorzono;
- nie wiem.

To jest deklaracja użytkownika, nie zatwierdzony stan.

### Ekran 5 — prawnik lub organizacja

Pokazywany obowiązkowo przy detention, odmowie przyjęcia wniosku, decyzji negatywnej, powrocie albo niejasnym terminie.

- Mam prawnika / organizację.
- Miałem, ale nie mam kontaktu.
- Nie mam.
- Nie wiem.

Jeśli ma:

- imię i nazwisko;
- organizacja / kancelaria;
- telefon;
- e-mail;
- dowolne pole „Napisz wszystko, co wiesz”;
- czy prawnik wie o nowym dokumencie, odmowie przyjęcia, terminie albo ryzyku deportacji.

Dane kontaktowe nie tworzą automatycznie mandatu ani dostępu do profilu.

### Ekran 6 — miejsce zamieszkania na wolności

- w otwartym ośrodku;
- poza ośrodkiem;
- bez stałego miejsca;
- nie wiem.

### Ekran 7 — pieniądze na życie poza ośrodkiem

Pokazywany wyłącznie osobie, która deklaruje procedurę i życie poza otwartym ośrodkiem.

Pytanie użytkowe:

> Czy dostajesz co miesiąc pieniądze na życie, ponieważ mieszkasz poza ośrodkiem?

Odpowiedzi:

- tak, dostaję;
- wcześniej dostawałem, ale przestałem;
- złożyłem wniosek, ale jeszcze nic nie dostałem;
- nie składałem osobnego wniosku;
- nie wiem.

Dalsze pytania warunkowe:

- liczba osób w rodzinie objętej pomocą: 1 / 2 / 3 / 4 lub więcej / nie wiem;
- ostatnia otrzymana wypłata;
- zmiana adresu po złożeniu wniosku;
- czy nowy adres został zgłoszony;
- możliwość dodania pisma albo potwierdzenia.

Interfejs nie nazywa tego na początku „świadczeniem pieniężnym”. Kwoty pokazuje dopiero w wyjaśnieniu i pobiera je z wersjonowanego rejestru źródeł, nie z kodu komponentu.

### Ekran 8 — ostatni dokument tożsamości

> Dodaj zdjęcie obu stron ostatniego dokumentu, który potwierdza Twoją tożsamość lub pobyt. Dzięki temu AzylGo może przypomnieć o końcu ważności dokumentu.

Można pominąć z powodem:

- nie mam dokumentu;
- dokument zabrano;
- dokument zgubiłem;
- dodam później.

System nie zakłada automatycznie, że dokument jest TZTC.

### Ekran 9 — wszystkie dokumenty

> Dodaj wszystkie dokumenty dotyczące Twojej sytuacji. Możesz dodać jeden plik, kilka plików albo wiele zdjęć. Nie musisz ich porządkować ani znać nazw.

Działania:

- zrób zdjęcia;
- wybierz zdjęcia;
- wybierz pliki PDF;
- dodaj kolejną partię;
- zapisz i wróć później.

### Ekran 10 — odbiór materiału

> Dokumenty zostały zapisane. Teraz je porządkujemy. Nic nie zostało wysłane do urzędu ani prawnika.

Pokazujemy rzeczywisty stan: przesyłanie / zapisane / oczekuje na analizę / analiza częściowa / potrzebna kontrola / błąd z możliwością ponowienia.

### Ekran 11 — robocze podsumowanie

Trzy sekcje:

- `Co potwierdzają dokumenty`;
- `Co powiedziałeś`;
- `Czego jeszcze nie wiemy`.

System może zaproponować mapę postępowań, ale oznacza ją jako `Do sprawdzenia`.

### Ekran 12 — jeden następny krok

Przykłady:

- dodaj brakującą stronę decyzji;
- podaj datę faktycznego doręczenia;
- sprawdź kontakt do prawnika;
- rozpocznij przygotowanie do wywiadu;
- przejdź do problemu z wypłatami;
- sprawa wymaga pilnego sprawdzenia przez prawnika;
- poczekaj na zakończenie analizy dokumentów.

## 7. Główne profile flow

### Flow A — detention + wniosek nieprzyjęty

Minimum do ustalenia:

- lokalizacja ośrodka;
- kiedy i komu zadeklarowano zamiar złożenia wniosku;
- ustnie czy pisemnie;
- czy istnieje potwierdzenie, protokół, notatka albo odmowa;
- czy istnieje decyzja powrotowa;
- czy wiadomo, czy decyzja jest ostateczna / prawomocna / wykonalna;
- ostatnie postanowienie o umieszczeniu albo przedłużeniu pobytu;
- znane terminy;
- prawnik i kontakt;
- możliwe ryzyko szybkiego wykonania decyzji;
- dokumenty medyczne lub informacje o szczególnym traktowaniu, jeżeli osoba chce je przekazać.

Wynik systemu: mapa ryzyk i braków oraz obowiązkowy review prawnika. System nie rozstrzyga samodzielnie skuteczności odmowy, wykonalności powrotu ani podstaw zwolnienia.

### Flow B — detention + procedura ochrony

Minimum:

- pierwszy czy kolejny wniosek;
- etap ochrony;
- wywiad i protokół;
- decyzje w ochronie;
- równoległy powrót / Dublin;
- ostatnie postanowienie detention;
- terminy z dokumentów i doręczeń;
- prawnik;
- przesłanki wymagające szczególnego traktowania;
- możliwe alternatywy wobec detention jako kandydat do analizy człowieka.

Flow tworzy co najmniej dwa niezależne cele pracy: status i przygotowanie ochrony oraz kontrola detention. Zwolnienie nie zamyka procedury ochrony.

### Flow C — na wolności + procedura ochrony

Minimum:

- etap ochrony;
- pierwszy czy kolejny wniosek;
- ostatni dokument tożsamości;
- wywiad / protokół / oczekiwanie na wywiad;
- decyzje i doręczenia;
- adres korespondencyjny;
- otwarty ośrodek czy życie poza nim;
- pomoc pieniężna poza ośrodkiem;
- prawnik albo organizacja;
- komplet dokumentów.

Potencjalne następne workflow: przygotowanie do wywiadu, uzupełnienie historii i dowodów, sprostowanie protokołu, odwołanie, kontrola TZTC, zmiana adresu, wypłaty, oczekiwanie na decyzję.

### Flow D — na wolności + poza procedurą / nieprzyjęty wniosek / nieznany stan

Minimum:

- wcześniejsze wnioski i ich wyniki;
- deklaracja zamiaru złożenia;
- powrót / Dublin / inne decyzje;
- miejsce pobytu i bezpieczny kontakt;
- prawnik;
- komplet dokumentów;
- powód braku pewności.

Brak aktywnej procedury nie prowadzi do martwego końca. Wynik może otworzyć ścieżkę ustalenia statusu, przyjęcia wniosku, kolejnego wniosku, pobytu humanitarnego, pobytu tolerowanego lub innej analizy — zawsze jako propozycję do zatwierdzenia.

### Flow E — niedawne zwolnienie z detention

Jest nakładką na Flow C albo D. Dodaje:

- nocleg na dziś i najbliższe dni;
- transport;
- leki i kontynuację leczenia;
- odzyskanie dokumentów i rzeczy;
- obowiązki po zwolnieniu;
- adres do korespondencji;
- dalsze terminy sądowe i administracyjne.

## 8. Document Inbox v1.18

### 8.1 Zmiana architektury

Dokumenty mogą zostać dodane do profilu przed rozpoznaniem sprawy. Nie wymagamy istniejącego `caseId` ani kategorii wybranej przez użytkownika.

Po analizie dokument można powiązać z:

- jednym lub wieloma postępowaniami;
- jedną lub wieloma sprawami roboczymi;
- konkretnym zdarzeniem;
- checklistą braków;
- członkiem rodziny albo inną osobą, jeśli wymaga rozdzielenia.

### 8.2 Upload

Wymagania:

- upload wielu plików i zdjęć;
- dodawanie partiami;
- wznowienie po błędzie lub przerwaniu połączenia;
- widoczny postęp każdego pliku;
- brak utraty plików już zapisanych;
- limit pojedynczego pliku oraz osobny limit sesji/profilu;
- zachowanie oryginału;
- hash pliku do wykrywania duplikatów;
- propozycja duplikatu bez automatycznego usunięcia;
- weryfikacja typu po treści, nie tylko rozszerzeniu;
- skanowanie i izolowane przetwarzanie;
- bezpieczne preview poza głównym originem aplikacji;
- brak tekstu dokumentu w logach, analytics i komunikatach błędów.

### 8.3 Grupowanie

System tworzy `document bundle` z wielu zdjęć. Proponuje:

- które zdjęcia są stronami jednego dokumentu;
- kolejność stron;
- możliwe duplikaty;
- brakujące numery stron;
- kopertę / potwierdzenie doręczenia jako osobny, ale powiązany element;
- dokumenty prawdopodobnie dotyczące innej osoby.

Użytkownik albo reviewer może połączyć, rozdzielić i zmienić kolejność. System nie kasuje oryginałów.

### 8.4 Klasyfikacja dokumentów

Pierwszy katalog obejmuje co najmniej:

- dokument tożsamości / TZTC / karta pobytu / paszport;
- protokół zatrzymania;
- postanowienie o umieszczeniu w strzeżonym ośrodku;
- postanowienie o przedłużeniu;
- decyzja powrotowa;
- dokumenty dotyczące zakazu wjazdu;
- potwierdzenie zamiaru lub złożenia wniosku o ochronę;
- protokół wniosku, jeśli istnieje;
- wezwanie na wywiad;
- protokół wywiadu;
- decyzja pozytywna;
- decyzja negatywna;
- decyzja o niedopuszczalności;
- dokument trybu przyspieszonego;
- odwołanie / decyzja Rady do Spraw Uchodźców;
- pismo lub wyrok WSA / NSA;
- Dublin;
- dokument medyczny;
- pełnomocnictwo;
- dowód w sprawie;
- pismo ogólne;
- nieznany.

Katalog jest wersjonowany i rozszerzalny. `unknown` pozostaje normalnym wynikiem.

## 9. Model danych

### 9.1 Nowe byty

#### `profile_observations`

Jednostkowe ustalenie:

- `profile_id`;
- `subject_key`, np. `protection.application.accepted`;
- `value_json`;
- `source_type`: `user`, `helper`, `document`, `ocr`, `system_inference`, `professional`;
- `source_id`;
- `confidence`: `unknown`, `low`, `medium`, `high`;
- `verification_status`: `unreviewed`, `confirmed`, `rejected`, `superseded`, `conflicted`;
- `recorded_by_account_id`;
- `recorded_at`;
- `verified_by_account_id` i `verified_at`.

#### `document_upload_sessions`

Sesja zbiorczego uploadu z postępem, statusem i możliwością wznowienia.

#### `document_assets`

Oryginalny plik lub zdjęcie. Nie jest jeszcze dokumentem prawnym.

#### `document_bundles`

Roboczy dokument złożony z jednego lub wielu assets.

#### `document_bundle_pages`

Kolejność i relacja strony do bundle.

#### `proceeding_candidates`

Proponowane postępowanie:

- rodzaj;
- etap;
- organ;
- numery spraw;
- status roboczy;
- confidence;
- powiązane dokumenty i obserwacje;
- `review_status`.

#### `procedural_events`

Zdarzenia na osi czasu: zatrzymanie, złożenie zamiaru, przyjęcie wniosku, wywiad, wydanie decyzji, doręczenie, odwołanie, postanowienie sądu, zwolnienie, wykonanie zadania.

#### `deadline_candidates`

Data i reguła robocza z osobnym trigger event, źródłem, confidence i stanem weryfikacji. Dopiero potwierdzony kandydat może stać się istniejącym verified deadline.

#### `case_classification_reviews`

Decyzja reviewera: zatwierdzenie, korekta albo odrzucenie propozycji systemu z uzasadnieniem.

### 9.2 Relacja z istniejącym modelem

- `person_profiles` pozostaje profilem osoby;
- `portal_cases` pozostaje roboczym obiektem działania, a nie jedynym obrazem sytuacji prawnej;
- jedna `portal_case` może być powiązana z jednym albo kilkoma `proceeding_candidates`;
- dokument może początkowo należeć tylko do profilu, a później do spraw;
- istniejące `case_document_analyses` można migrować do modelu per-bundle albo zachować jako etap asset/bundle analysis;
- `profile_context_history` musi dopuszczać `unknown` lub zostać zastąpione obserwacjami;
- żadna migracja nie usuwa istniejących spraw i dokumentów.

## 10. Silnik rekonstrukcji

Pipeline:

1. przyjmij deklaracje użytkownika;
2. bezpiecznie zapisz assets;
3. OCR / ekstrakcja;
4. zaproponuj grupowanie stron;
5. rozpoznaj typ dokumentu;
6. wyodrębnij organ, numer, daty, osobę, etap i literalne pouczenie;
7. utwórz obserwacje z provenance;
8. wykryj konflikty i braki;
9. zaproponuj równoległe postępowania;
10. zastosuj tylko aktywne, wersjonowane reguły prawne;
11. utwórz action candidates;
12. skieruj do human review według ryzyka;
13. po zatwierdzeniu zaktualizuj gabinet, zadania i terminy.

AI nie może bezpośrednio:

- zmienić zatwierdzonego faktu;
- potwierdzić terminu;
- wysłać dokumentu;
- otworzyć lub zamknąć sprawy prawnej;
- przyznać dostępu;
- podjąć działania w imieniu użytkownika.

## 11. Reguły prawne

Każda reguła ma:

- stabilny `rule_key`;
- jurysdykcję;
- akt i jednostkę redakcyjną;
- oficjalne źródło;
- datę sprawdzenia;
- okres obowiązywania;
- warunki wejściowe;
- wymagane dowody;
- wynik informacyjny dla osoby;
- kandydat działania dla prawnika;
- poziom ryzyka;
- wymagany poziom review;
- wersję;
- status: `draft`, `validated`, `active`, `superseded`, `disabled`.

Reguły sporne, zależne od wykładni albo aktualnej praktyki nie są przedstawiane użytkownikowi jako pewnik. System może pokazać:

> Dokumenty wskazują na sytuację wymagającą oceny prawnika. Nie możemy bezpiecznie potwierdzić skutku prawnego automatycznie.

## 12. Gabinet osoby

### 12.1 Strona główna

Kolejność:

1. krytyczne ryzyko lub potwierdzony pilny termin;
2. jedna karta `Co zrobić teraz`;
3. `Czekamy na Ciebie` — brakujący dokument, data, odpowiedź lub podpis;
4. `Twoja sytuacja` — prosty widok równoległych postępowań;
5. `Dokumenty w trakcie sprawdzania`;
6. `Ważność dokumentu tożsamości`;
7. ostatnia aktywność i review prawnika.

Nie pokazujemy dekoracyjnych statystyk ani „procentu gotowości profilu”.

### 12.2 Widok sytuacji

Dla osoby prosty język:

- Ochrona międzynarodowa — czekamy na wywiad.
- Detention — ostatnie postanowienie wymaga sprawdzenia.
- Powrót — znaleźliśmy decyzję, ale jej aktualny skutek nie został jeszcze potwierdzony.

Każdy status pokazuje źródło:

- potwierdzone dokumentem;
- podane przez Ciebie;
- znalezione przez AzylGo — do sprawdzenia;
- potwierdzone przez prawnika;
- nieznane.

### 12.3 Widok profesjonalny

Reviewer widzi:

- oś czasu;
- równoległe postępowania;
- dokumenty i kompletność;
- konflikty;
- kandydaty terminów;
- reguły, które uruchomiły propozycję;
- listę decyzji do zatwierdzenia;
- proponowane zadania i workflow;
- możliwość korekty z obowiązkowym powodem.

## 13. Human review i pętla uczenia

### Poziomy review

- **R0** — rutynowe dane bez skutku prawnego; automatyczny zapis z możliwością poprawy.
- **R1** — klasyfikacja dokumentu lub brak strony; review operacyjne.
- **R2** — status postępowania, kandydat terminu, negatywna decyzja, kolejne wnioski; review kompetentnej osoby.
- **R3** — detention, deportation, odmowa przyjęcia wniosku, ECHR art. 2/3, samouszkodzenie, medycyna kryzysowa; pilny review prawnika/specjalisty.

Korekta reviewera jest zapisywana jako strukturalna etykieta i audyt. Nie wolno wykorzystywać pełnej treści realnej sprawy do trenowania zewnętrznego modelu bez osobnej podstawy, polityki i decyzji Product Ownera.

## 14. Co jeśli — obowiązkowe edge cases

1. Użytkownik nie wie, czy jest w procedurze — zapisujemy `unknown`, preferujemy dokumenty i review.
2. Nie ma kopii wniosku — nie oznaczamy, że wniosku nie złożono.
3. Ma tylko jedną stronę decyzji — wykrywamy niekompletność, nie obliczamy terminu.
4. Nie ma koperty — osobno pytamy o faktyczne doręczenie i oznaczamy uncertainty.
5. Wgrał 60 zdjęć — sesja partiami, wznowienie, grupowanie, bez ręcznej kategorii.
6. Zdjęcia są w złej kolejności — system proponuje kolejność, reviewer może poprawić.
7. Wgrano dokument członka rodziny — wykrycie konfliktu danych; brak automatycznego przypisania.
8. Są dwa numery spraw — tworzymy dwa identyfikatory albo konflikt, nie nadpisujemy.
9. Ochrona i powrót istnieją równolegle — dwa proceedings, wspólna analiza skutków.
10. To kolejny wniosek — osobny typ i obowiązkowy review skutków.
11. Osoba została zwolniona — detention otrzymuje zdarzenie `released`, ale nie zamyka ochrony ani powrotu.
12. OCR myli datę dokumentu z datą doręczenia — model danych uniemożliwia ich zlanie.
13. OCR jest niepewny — wartość ma low confidence i nie uruchamia terminu.
14. Dokument jest w innym języku — zachowujemy oryginał, tłumaczenie jest osobnym artefaktem.
15. Analiza nie działa — dokument nadal jest dostępny, a praca ręczna możliwa.
16. Brak połączenia — zapisane pliki pozostają; kolejna partia może być wznowiona.
17. Użytkownik zmienia odpowiedź — nowa obserwacja, poprzednia superseded; historia pozostaje.
18. Prawnik nie odpowiada — tworzymy zadanie kontaktu lub potrzebę nowej pomocy, nie usuwamy relacji.
19. Dokument tożsamości wygasa — kandydat przypomnienia powstaje z odczytanej daty, ale data musi być potwierdzona.
20. Nowy dokument zmienia mapę sprawy — system tworzy propozycję zmiany i review, nie nadpisuje zatwierdzonego stanu.
21. Użytkownik jest na wspólnym komputerze — preview dokumentów wymaga jawnego otwarcia, a wylogowanie czyści urządzenie.
22. Plik jest złośliwy — nie jest renderowany w originie aplikacji; procesowanie jest izolowane.
23. Użytkownik chce usunąć dokument — UI wyjaśnia konsekwencje i zależności; audyt pozostaje zgodnie z polityką.
24. System nie potrafi sklasyfikować — `unknown` plus konkretne pytanie lub review, nigdy losowy workflow.

## 15. Zakres v1.18

### Wchodzi

- obowiązkowy onboarding sytuacji dla konta własnej sprawy;
- `unknown` jako prawidłowy stan w UI, API i bazie;
- cztery główne flow oraz nakładka po zwolnieniu;
- prosta gałąź pomocy pieniężnej poza ośrodkiem;
- ręczne dane kontaktowe prawnika bez automatycznego dostępu;
- profilowy multi-upload przed utworzeniem sprawy;
- upload partiami i wznowienie;
- pierwsza wersja document bundle/page grouping;
- rozszerzona klasyfikacja dokumentów z `unknown`;
- provenance i confidence;
- proceeding candidates i procedural events;
- kolejka human review;
- robocza mapa sytuacji dla osoby i reviewerów;
- jedna rekomendowana następna czynność;
- przypomnienie o ważności ID po potwierdzeniu daty;
- migracje kompatybilne z istniejącymi danymi;
- lokalizacja przez stabilne klucze i RTL-ready UI;
- testy autoryzacji, danych, uploadu, niepewności i głównych flow.

### Nie wchodzi

- pełna automatyzacja wszystkich środków prawnych;
- automatyczne składanie odwołań, skarg lub wniosków;
- automatyczne potwierdzenie terminu prawnego;
- pełny import 3 GB historycznych akt;
- automatyczne scalanie duplikatów profili;
- trenowanie modelu na realnych sprawach;
- gwarancja przydzielenia prawnika, zwolnienia lub ochrony;
- zastąpienie profesjonalnej oceny wysokiego ryzyka.

## 16. Kryteria akceptacji

### Produkt

- osoba po rejestracji nie trafia do pustego gabinetu;
- nie powtarzamy języka, imienia ani nazwiska;
- helper nie widzi pytań o własną procedurę;
- onboarding można przerwać i wznowić;
- każde zakończenie prowadzi do jednego konkretnego działania;
- użytkownik rozumie, co zapisano, co przeanalizowano i czego nie wysłano.

### Prawo i bezpieczeństwo

- nie istnieje ścieżka, która zamienia `unknown` na `not_in_procedure`;
- data dokumentu i doręczenia są osobne;
- AI nie potwierdza terminów ani statusu prawnego;
- każda wysokoryzykowna propozycja trafia do review;
- reguły mają źródło, wersję i datę obowiązywania;
- konflikt dokumentów jest widoczny;
- brak dokumentu nie jest dowodem braku postępowania.

### Dokumenty

- można dodać co najmniej 60 zdjęć w wielu partiach;
- pojedynczy błąd nie kasuje zapisanej partii;
- użytkownik nie wybiera kategorii przed uploadem;
- oryginały pozostają niezmienione;
- system nie usuwa automatycznie duplikatów;
- można poprawić grupowanie i kolejność;
- wynik rozróżnia `stored`, `processing`, `classified`, `needs_review`, `reviewed`, `failed`.

### Autoryzacja i prywatność

- użytkownik własnej sprawy nie może pobrać ani odczytać cudzego assetu, bundle, observation, proceeding ani review;
- helper widzi tylko profile objęte mandatem lub organizacyjnym dostępem;
- odwołanie dostępu działa również dla wyników OCR, preview i kolejki;
- dane dokumentu nie trafiają do URL, logów, analytics ani notification preview;
- wszystkie działania review i zmiany klasyfikacji są audytowane.

### UX i dostępność

- pełny flow działa przy 360 px;
- działa klawiaturą i ma widoczny focus;
- długie tłumaczenia nie łamią układu;
- RTL używa logical properties;
- status nie zależy wyłącznie od koloru;
- upload ma loading, partial, offline, failed, retry i success;
- 200% zoom pozostaje używalny.

## 17. Metryki pilota

Nie mierzymy „ukończenia ankiety” jako głównego sukcesu. Mierzymy:

- odsetek profili, dla których po onboardingu istnieje jeden jasny next step;
- odsetek dokumentów poprawnie pogrupowanych;
- odsetek proceeding candidates zatwierdzonych bez korekty;
- typy i częstotliwość korekt reviewerów;
- czas od pierwszego uploadu do roboczego podsumowania;
- odsetek wykrytych brakujących stron i kopert;
- liczba błędnych automatycznych eskalacji i przeoczonych eskalacji;
- odsetek osób wracających do przerwanego uploadu;
- liczba przypadków, w których osoba musiała ponownie podać tę samą informację;
- czas pracy prawnika potrzebny do zatwierdzenia mapy sprawy.

## 18. Plan decyzji Product Ownera

Przed implementacją Product Owner zatwierdza:

1. nazwę i granicę v1.18;
2. obowiązkowość uploadu ID i możliwość pominięcia;
3. czy pierwszy pilot obejmuje wszystkie cztery główne flow, czy najpierw Flow C + dokumenty;
4. maksymalny limit sesji uploadu i retencję niedokończonych plików;
5. kto może wykonywać review R1/R2/R3;
6. czy reviewer może publikować użytkownikowi poprawioną prostą informację bez dodatkowego zatwierdzenia;
7. które typy dokumentów są obowiązkowe w katalogu pierwszego wydania;
8. jakie organizacje i realne zasoby mogą być pokazane jako eskalacja;
9. czy v1.18 ma wejść do kontrolowanego pilota, czy tylko do staging.

Po zatwierdzeniu tego dokumentu powstaje `docs/release-v1.18.md`, migracje, implementacja pionowymi slice’ami oraz draft PR z testami.
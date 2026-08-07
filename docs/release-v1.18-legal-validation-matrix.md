# AzylGo v1.18 — matryca walidacji prawnej

Status: materiał roboczy do zatwierdzenia przez prawnika  
Data źródeł: 7 sierpnia 2026  
Zasada: matryca opisuje, co system ma rozpoznawać i weryfikować. Nie zamienia automatycznej klasyfikacji w poradę prawną.

## 1. Źródła bazowe

### Prawo krajowe

1. Ustawa z 13 czerwca 2003 r. o udzielaniu cudzoziemcom ochrony na terytorium RP — tekst jednolity Dz.U. 2025 poz. 223, z późniejszymi zmianami:  
   <https://dziennikustaw.gov.pl/DU/2025/223>
2. Ustawa z 21 lutego 2025 r. zmieniająca ustawę o udzielaniu ochrony — Dz.U. 2025 poz. 389:  
   <https://dziennikustaw.gov.pl/DU/2025/389>
3. Ustawa z 12 grudnia 2013 r. o cudzoziemcach — tekst jednolity Dz.U. 2025 poz. 1079, z późniejszymi zmianami:  
   <https://dziennikustaw.gov.pl/DU/2025/1079>
4. Kodeks postępowania administracyjnego — tekst jednolity Dz.U. 2025 poz. 1691:  
   <https://dziennikustaw.gov.pl/DU/2025/1691>
5. Prawo o postępowaniu przed sądami administracyjnymi — tekst jednolity Dz.U. 2024 poz. 935, z późniejszymi zmianami:  
   <https://dziennikustaw.gov.pl/DU/2024/935>

### Aktualne komunikaty urzędowe

6. Ograniczenie prawa do złożenia wniosku o ochronę międzynarodową — UdSC, aktualizacja 16.07.2026:  
   <https://www.gov.pl/web/udsc/ograniczenie-prawa-do-zlozenia-wniosku-o-ochrone-miedzynarodowa>
7. Rodzaje przyznawanej pomocy — UdSC:  
   <https://www.gov.pl/web/udsc/rodzaje-przyznawanej-pomocy>
8. Pomoc socjalna w trakcie procedury uchodźczej — UdSC:  
   <https://www.gov.pl/web/udsc/pomoc-socjalna-w-trakcie-procedury-uchodzczej>
9. Wniosek o wydanie / wymianę TZTC — UdSC:  
   <https://www.gov.pl/web/udsc/wniosek-o-wymiane-tymczasowego-zaswiadczenia-tozsamosci-cudzoziemca>
10. Informacja o czasie rozpatrywania wniosków o TZTC i innych dokumentów — UdSC, 20.04.2026:  
    <https://www.gov.pl/web/udsc/informacja-o-czasie-rozpatrywania-wnioskow-o-wydanie-lub-wymiane-tztc-karty-pobytu-oraz-genewskiego-dokumentu-podrozy>

## 2. Zasada techniczna

Każdy wiersz poniższej matrycy ma zostać później zapisany jako wersjonowana reguła z:

- `rule_key`;
- aktem, artykułem i ustępem;
- oficjalnym źródłem;
- datą sprawdzenia;
- datą wejścia w życie i ewentualnego wygaśnięcia;
- warunkami wejściowymi;
- minimalnymi dokumentami / obserwacjami;
- poziomem pewności;
- skutkiem informacyjnym;
- kandydatem działania;
- poziomem human review;
- historią zmian.

## 3. Ochrona międzynarodowa

| Obszar | Co system ustala | Minimalne źródła danych | Wynik automatyczny | Review |
|---|---|---|---|---|
| Zamiar złożenia wniosku | Czy osoba deklarowała zamiar, komu, kiedy, gdzie i w jakiej formie | odpowiedź osoby, pismo, notatka, dokument SG, pełnomocnik | obserwacja `intent_declared`; nigdy automatyczne `application_accepted` | R2; R3 przy odmowie/ograniczeniu |
| Przyjęcie wniosku | Czy wniosek został formalnie przyjęty i jakiego dnia | dokument, numer sprawy, TZTC, protokół, późniejsza korespondencja | kandydat procedury ochronnej | R2 przy braku dokumentu lub konflikcie |
| Pierwszy / kolejny wniosek | Czy wcześniej wydano decyzję ostateczną w odniesieniu do wcześniejszego wniosku | wszystkie wcześniejsze decyzje, oś czasu | osobny typ proceeding; brak uproszczonego skutku prawnego | R2 obowiązkowo |
| Etap przed wywiadem | Czy jest wezwanie i czy wywiad już się odbył | wezwanie, protokół, deklaracja osoby | workflow przygotowania do wywiadu | R1/R2 |
| Etap po wywiadzie | Czy protokół istnieje, czy są braki / błędy / dowody do uzupełnienia | protokół, pisma, dowody | workflow uzupełnienia historii i dowodów | R2 dla znaczenia prawnego |
| Decyzja pozytywna | Rodzaj udzielonej ochrony i data doręczenia | pełna decyzja, pouczenie, doręczenie | kandydat wyniku: status uchodźcy / ochrona uzupełniająca | R2 |
| Decyzja negatywna | Organ, zakres odmowy, data wydania, doręczenie, pouczenie | pełna decyzja, koperta, potwierdzenie odbioru | alert, kompletność, kandydat terminu; bez automatycznego liczenia | R3 |
| Niedopuszczalność | Czy dokument rzeczywiście uznaje wniosek za niedopuszczalny i z jakiej przyczyny | decyzja, wcześniejsze postępowania | osobny proceeding stage, nie ogólna „odmowa” | R3 |
| Tryb przyspieszony | Czy decyzja lub akta wskazują rozpoznanie w trybie przyspieszonym | decyzja, pouczenie, zawiadomienia | flaga proceduralna i podwyższona pilność | R3 |
| Umorzenie / dalsze ubieganie się | Czy wydano decyzję o umorzeniu albo odmowie uwzględnienia oświadczenia o dalszym ubieganiu się | decyzja, oświadczenia, doręczenia | odrębny stage; recovery workflow | R3 |
| Rada do Spraw Uchodźców | Czy odwołanie zostało wniesione, kiedy i czego dotyczy | odwołanie, potwierdzenie, decyzja Rady | proceeding appeal | R3 |
| WSA / NSA | Czy wniesiono skargę, jaki jest etap i jakie orzeczenia wydano | skarga, wezwania, postanowienia, wyroki, doręczenia | proceeding judicial review | R3 |
| Dublin | Czy istnieje postępowanie przejęcia/przekazania i jakie są terminy | decyzje, wezwania, korespondencja | osobny proceeding, nigdy element zwykłego statusu ochrony | R3 |

Uwagi prawne:

- Ustawa o ochronie definiuje kolejny wniosek odrębnie; system nie może opierać tej klasyfikacji wyłącznie na odpowiedzi osoby.
- Do postępowań stosuje się KPA, o ile ustawa szczególna nie stanowi inaczej.
- Tryb przyspieszony jest odrębnym trybem i wymaga rozpoznania z dokumentu, nie z nazwy pliku.

## 4. Ograniczenie możliwości złożenia wniosku

Aktualny komunikat UdSC wskazuje, że czasowe ograniczenie obowiązujące na granicy z Białorusią zostało przedłużone rozporządzeniem z 13 lipca 2026 r. od 20 lipca 2026 r. na kolejny okres 60 dni. Komunikat opisuje również ustawowe wyjątki, w których wniosek powinien zostać przyjęty mimo ograniczenia.

Reguła produktowa:

- nie kodujemy jednego boolean `asylum_suspended`;
- zapisujemy miejsce, czas, obowiązujący akt, deklarowane okoliczności i potencjalny wyjątek;
- system pokazuje zakres obowiązywania reguły i datę źródła;
- przy każdej odmowie przyjęcia powstaje R3 review;
- system nie rozstrzyga automatycznie, czy konkretna osoba spełnia wyjątek;
- przepisy czasowe muszą mieć automatyczne wygaszenie po końcu okresu obowiązywania albo wymagać nowej wersji źródła.

| Pytanie | Automatyzacja | Review |
|---|---|---|
| Czy ograniczenie obowiązywało w dacie i miejscu zdarzenia? | możliwe po sprawdzeniu wersji reguły | R2 przy niejasnym miejscu/dacie |
| Czy osoba należy do jednej z ustawowych kategorii wyjątkowych? | wyłącznie kandydat na podstawie faktów | R3 |
| Czy wniosek nie został przyjęty z powodu ograniczenia, z innego powodu czy bez wyjaśnienia? | klasyfikacja dokumentów i deklaracji | R3 |
| Czy istnieje pilny środek krajowy lub międzynarodowy? | system może otworzyć checklistę | R3; decyzja prawnika |

## 5. Postępowanie powrotowe

| Obszar | Co system ustala | Wynik | Review |
|---|---|---|---|
| Istnienie decyzji powrotowej | organ, data, numer, adresat, zakres | proceeding candidate `return` | R2 |
| Ostateczność / prawomocność | ścieżka odwoławcza, daty doręczeń, decyzje kolejnych instancji | tylko kandydat statusu | R3 |
| Wykonalność | wszystkie zdarzenia, środki zaskarżenia, ochrona, kolejny wniosek, sądy | brak automatycznego prostego wyniku | R3 obowiązkowo |
| Zakaz ponownego wjazdu | istnienie, zakres, okres, państwa / SIS | osobna cecha decyzji | R3 |
| Dobrowolny wyjazd / wykonanie przymusowe | literalna treść decyzji i późniejsze zdarzenia | tasks i alerty bez założenia aktualności | R3 |
| Związek z ochroną | pierwszy/kolejny wniosek, etap i daty | dwa równoległe proceedings + relation | R3 |
| Pobyt humanitarny / tolerowany | przesłanki, decyzje, postępowania i właściwy organ | candidate workflow | R3 |

Zasada: sam fakt znalezienia decyzji powrotowej nie oznacza komunikatu „deportacja jest aktywna”. System musi ustalić ostateczność, wykonalność, środki zaskarżenia, ochronę, Dublin i decyzje sądowe.

## 6. Detention / strzeżony ośrodek

### Ustalenia z ustawy o cudzoziemcach

- art. 398 przewiduje środki inne niż umieszczenie w strzeżonym ośrodku lub areszcie;
- środki mogą obejmować zgłaszanie się do wskazanego organu, zabezpieczenie pieniężne, depozyt dokumentu podróży oraz zamieszkiwanie w wyznaczonym miejscu;
- art. 400 zakazuje wydania postanowienia o umieszczeniu, jeżeli mogłoby to spowodować niebezpieczeństwo dla życia lub zdrowia albo stan psychofizyczny uzasadnia domniemanie doznania przemocy;
- przy przedłużeniu sąd ocenia możliwość zastosowania środków alternatywnych;
- na postanowienie o umieszczeniu lub przedłużeniu przysługuje zażalenie w terminie wskazanym w ustawie, liczonym od doręczenia;
- art. 406 reguluje zwolnienie, wniosek o zwolnienie, ocenę alternatyw i zażalenie na odmowę; system musi rozróżniać postanowienie sądu od postanowienia organu SG.

| Obszar | Co system ustala | Wynik | Review |
|---|---|---|---|
| Podstawa detention | postanowienie, organ/sąd, data, podstawa, okres | proceeding `detention` | R3 |
| Ostatnie przedłużenie | data wydania, data doręczenia, okres, argumentacja | next-action candidate | R3 |
| Zażalenie | czy przysługuje, czy wniesiono, doręczenie, sąd | deadline candidate bez automatycznego potwierdzenia | R3 |
| Wniosek o zwolnienie | ostatnie rozstrzygnięcie, upływ czasu, nowe okoliczności | workflow candidate | R3 |
| Art. 400 | zdrowie, stan psychofizyczny, przemoc/tortury, dokumentacja | urgent legal/medical review | R3 |
| Alternatywy | adres, osoba/organizacja, możliwość zgłaszania, dokument, zabezpieczenie | propozycja checklisty | R3 |
| Cel i możliwość wykonania | działania SG, dokument podróży, powrót/Dublin, opóźnienia | conflict/viability review | R3 |
| Zwolnienie | data, podstawa, warunki, obowiązki | event `released`; detention closed, inne proceedings pozostają | R2/R3 |

Zasada: system domyślnie bada podstawy zwolnienia i alternatywy, ale nie obiecuje zwolnienia i nie składa środka bez zatwierdzenia prawnika.

## 7. Doręczenia i terminy

Model obowiązkowy:

- `document_issued_at` — data dokumentu;
- `service_event_at` — data zdarzenia doręczenia;
- `service_method` — poczta, osobiście, pełnomocnik, ogłoszenie, inne;
- `actual_received_at` — kiedy osoba faktycznie odebrała / zobaczyła;
- `service_evidence_document_id` — koperta, zwrotka, potwierdzenie;
- `deadline_candidate` — robocza data;
- `deadline_verified` — dopiero po kontroli człowieka.

System nie może:

- używać daty decyzji jako domyślnej daty początku terminu;
- obliczać terminu z samego OCR;
- pokazywać czerwonego odliczania dla daty niepotwierdzonej;
- zakładać, że brak koperty oznacza brak doręczenia;
- zakładać, że faktyczne nieprzeczytanie dokumentu wyklucza skutek doręczenia.

Matryca źródeł:

- ustawa szczególna;
- KPA;
- pouczenie;
- dowód doręczenia;
- pełnomocnictwo i doręczenie pełnomocnikowi;
- orzeczenie sądowe;
- kalendarz dni ustawowo wolnych;
- ręczna kontrola prawnika.

## 8. TZTC i dokumenty tożsamości

Aktualna strona UdSC wskazuje, że wniosek o wydanie/wymianę TZTC wymaga formularza i aktualnej fotografii, a dokument jest wysyłany pocztą. Komunikat z 20.04.2026 informuje o około dwumiesięcznym czasie rozpatrywania oraz prosi, aby nie składać wniosku wcześniej niż dwa miesiące przed końcem ważności.

Produkt:

- prosi o obie strony ostatniego ID, ale pozwala pominąć z powodu braku, utraty, zatrzymania lub późniejszego dodania;
- rozpoznaje typ dokumentu, datę wydania i ważności jako kandydaty;
- przypomnienie uruchamia się dopiero po potwierdzeniu daty;
- reguła „nie wcześniej niż dwa miesiące” jest źródłowo wersjonowana, a nie wpisana w komponent;
- bieżący czas obsługi jest komunikatem operacyjnym, nie gwarantowanym terminem prawnym;
- system rozróżnia brak dokumentu od braku procedury.

## 9. Pomoc pieniężna poza ośrodkiem

Aktualna strona UdSC podaje miesięczne kwoty na osobę zależne od liczby członków rodziny: 750 zł dla jednej osoby, 600 zł przy dwóch osobach, 450 zł przy trzech oraz 375 zł przy czterech osobach. Strona wskazuje, że chodzi o świadczenie na pokrycie we własnym zakresie kosztów pobytu poza ośrodkiem.

Produkt:

- pyta prostym językiem: „Czy dostajesz co miesiąc pieniądze na życie, ponieważ mieszkasz poza ośrodkiem?”;
- pokazuje gałąź tylko osobie w procedurze, która mieszka poza otwartym ośrodkiem;
- pyta o liczbę osób w rodzinie objętej pomocą;
- rozróżnia: otrzymuje / przestał otrzymywać / złożył i nie dostał / nie składał / nie wie;
- kwoty i zasady pochodzą ze source registry;
- brak wypłaty uruchamia diagnostykę: wniosek, adres, rachunek, korespondencja, ostatnia płatność i dokumenty;
- system nie stwierdza automatycznie prawa do świadczenia.

## 10. Pobyt humanitarny i tolerowany

Ustawa o cudzoziemcach reguluje oba rodzaje zgód i ich relację z postępowaniem powrotowym. Dla produktu oznacza to:

- nie pokazujemy ich jako swobodnego wyboru użytkownika;
- system wykrywa fakty i przesłanki, ale tworzy wyłącznie candidate workflow;
- decyzja powrotowa, zakaz wjazdu, kraj pochodzenia, zdrowie, rodzina, ryzyko art. 2/3 EKPC i możliwość wykonania powrotu są analizowane łącznie;
- dokładny wybór podstawy i środka należy do R3 review;
- zgoda humanitarna albo tolerowana jest osobnym wynikiem postępowania, nie „rodzajem ochrony międzynarodowej”.

## 11. Standardy ponadustawowe

W modelu prawnym należy przewidzieć osobne warstwy dla:

- Konwencji genewskiej;
- Europejskiej Konwencji Praw Człowieka, w szczególności art. 2, 3, 5 i 13;
- prawa Unii Europejskiej dotyczącego ochrony, powrotu, recepcji i Dublin;
- aktualnych orzeczeń TSUE, ETPCz, NSA i WSA;
- środków tymczasowych i pilnych.

W v1.18 nie powstaje automatyczny silnik orzecznictwa. System przechowuje jedynie możliwość powiązania reguły z orzeczeniem i skierowania sprawy do prawnika.

## 12. Stany prawnej pewności

Każde ustalenie wyświetlane użytkownikowi ma jeden ze stanów:

- `confirmed_document` — potwierdzone w pełnym dokumencie;
- `confirmed_professional` — potwierdzone przez uprawnioną osobę;
- `reported_user` — podane przez użytkownika;
- `extracted_unreviewed` — odczytane przez OCR/AI;
- `inferred_unreviewed` — wywnioskowane przez system;
- `conflicted` — źródła się nie zgadzają;
- `unknown` — brak wystarczających danych.

Żaden status `extracted_unreviewed` ani `inferred_unreviewed` nie może uruchomić wysyłki, zamknięcia sprawy ani potwierdzonego terminu.

## 13. Minimalny legal QA przed implementacją

Przed aktywacją każdej reguły prawnik zatwierdza:

1. właściwy tekst aktu po wszystkich zmianach;
2. zakres czasowy i terytorialny;
3. właściwy organ;
4. środek zaskarżenia i adresata;
5. zdarzenie rozpoczynające termin;
6. wymagane dokumenty i podpis;
7. różnicę między pierwszym a kolejnym wnioskiem;
8. wpływ ochrony, powrotu, Dublin i detention na siebie;
9. wyjątki, grupy szczególne i sytuacje medyczne;
10. prostą treść dla osoby;
11. warunek obowiązkowego review;
12. test negatywny, który dowodzi, że reguła nie uruchamia się poza zakresem.

## 14. Decyzje otwarte dla Product Ownera i prawnika

- pełna lista pierwszych reguł detention do aktywacji w v1.18;
- dokładne rozróżnienie „ostateczna”, „prawomocna” i „wykonalna” w modelu oraz UI;
- katalog zdarzeń i środków dla odmowy przyjęcia wniosku w czasie obowiązywania art. 33a;
- kiedy system może sam pokazać użytkownikowi roboczą ocenę, a kiedy tylko „prawnik sprawdza”;
- zakres pobytu humanitarnego/tolerowanego w pierwszym pilocie;
- źródła i cadence aktualizacji orzecznictwa;
- odpowiedzialność za finalne zatwierdzanie R3.

Dopóki decyzja pozostaje otwarta, reguła ma status `draft` albo `disabled`.
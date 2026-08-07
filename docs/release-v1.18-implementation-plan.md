# AzylGo v1.18 — plan wdrożenia

Status: plan techniczny do koncepcji, bez implementacji funkcji  
Gałąź koncepcyjna: `release/v1.18-concept`  
Punkt wyjścia: aktualny `main` po v1.17.5

## 1. Cel planu

Ten dokument przekłada zatwierdzany koncept v1.18 na małe, kompletne pionowe fragmenty. Nie uruchamiamy jednocześnie pełnego OCR, pełnego rule engine, pełnego panelu prawnika i nowego dashboardu. Każdy etap ma być testowalny, odwracalny i bezpieczny dla istniejących kont, profili, spraw oraz dokumentów.

## 2. Najważniejsze luki obecnej implementacji

### Model sytuacji

Obecnie profil przechowuje `currentLocation` i `protectionStatus`, a interfejs wymusza wartości binarne. Nie ma strukturalnego miejsca na:

- niepewność;
- źródło ustalenia;
- konflikt odpowiedzi z dokumentem;
- pierwszy i kolejny wniosek;
- równoległą ochronę, powrót, detention, Dublin i postępowania sądowe;
- zatwierdzenie albo korektę przez prawnika.

### Dokumenty

Obecny upload:

- wymaga istniejącej sprawy (`caseId`);
- wymaga kategorii wybranej przez użytkownika;
- przyjmuje jeden plik do 12 MB;
- nie ma sesji zbiorczej, wznowienia ani grupowania zdjęć;
- analizuje pojedynczy plik, nie cały dokument złożony z wielu zdjęć;
- nie wiąże jednego dokumentu z wieloma postępowaniami.

### OCR i analiza

Obecna analiza ma dobre zabezpieczenia: rozdziela OCR i analizę modelu, oznacza `requiresHumanReview`, nie liczy terminów i traktuje treść dokumentu jako niezaufaną. Brakuje jednak:

- analizy bundle;
- provenance na poziomie wyodrębnionego faktu;
- confidence per field;
- wersjonowanego katalogu dokumentów;
- wykrywania innej osoby lub członka rodziny;
- rekonstrukcji wielu postępowań;
- formalnej decyzji reviewera.

### UX

Obecny profil prowadzi z dwóch odpowiedzi bezpośrednio do Navigatora albo modułu detention. v1.18 musi najpierw ustalić niepewność i zebrać materiał, a dopiero później otworzyć właściwy workflow.

## 3. Architektura docelowa v1.18

```text
registration
    ↓
situation onboarding
    ↓
profile observations ───────────────┐
    ↓                               │
profile-level document inbox        │
    ↓                               │
assets → bundles → OCR/extraction   │
    ↓                               │
field observations + provenance ────┘
    ↓
proceeding candidates + timeline
    ↓
legal-rule candidates
    ↓
human review queue
    ↓
confirmed case map
    ↓
one next action + cases/tasks/deadlines
```

Istniejące `portal_cases` pozostają obiektami pracy. Nie stają się ontologią całej sytuacji prawnej.

## 4. Pionowe etapy implementacji

## Slice 0 — zatwierdzenie kontraktu produktu

### Zakres

- zatwierdzenie `release-v1.18-concept.md`;
- zatwierdzenie matrycy prawnej i otwartych decyzji;
- zamiana dokumentu koncepcyjnego na finalne `docs/release-v1.18.md`;
- aktualizacja `docs/product-decisions.md` i `docs/design/decisions.md`;
- zamrożenie stabilnych machine keys pierwszej wersji.

### Gate

Brak zmian kodu i migracji przed zatwierdzeniem przez Product Ownera.

## Slice 1 — provenance i niepewność

### Schemat

Dodać:

- `profile_observations`;
- `observation_conflicts` lub konflikt jako status obserwacji;
- indeksy po profilu, subject key i verification status;
- immutable audit zdarzeń potwierdzenia, odrzucenia i supersede.

### API

- tworzenie obserwacji onboardingowej;
- odczyt tylko dla uprawnionego profilu;
- zatwierdzanie/korygowanie tylko dla uprawnionego reviewera;
- klient nie przesyła `recorded_by_account_id` ani statusu potwierdzenia.

### UI

Pierwsza zmiana widoczna dla użytkownika:

- `Nie wiem / sprawdźmy w dokumentach` jako pełnoprawna odpowiedź;
- status źródła obok podsumowania;
- brak automatycznego mapowania unknown na wartość negatywną.

### Testy

- unknown round-trip;
- drugi użytkownik nie odczytuje obserwacji;
- helper bez mandatu nie odczytuje obserwacji;
- klient nie może sam zatwierdzić faktu;
- korekta nie kasuje poprzedniego źródła;
- konflikt jest jawny.

## Slice 2 — obowiązkowy onboarding sytuacji

### State machine

Osobny model wersjonowanego onboardingu:

- `not_started`;
- `in_progress`;
- `waiting_documents`;
- `processing_documents`;
- `needs_review`;
- `completed`;
- `blocked`.

Zapisujemy `onboarding_version`, aktualny krok i bezpieczny resume token związany z sesją, nie z URL.

### Ekrany

Implementować zgodnie z konceptem:

1. wyjaśnienie;
2. ryzyko;
3. miejsce pobytu;
4. wniosek o ochronę;
5. znany etap;
6. prawnik;
7. miejsce zamieszkania;
8. pieniądze poza ośrodkiem;
9. ostatni ID;
10. wszystkie dokumenty;
11. wynik roboczy;
12. następny krok.

Pytania warunkowe powstają z machine keys, a nie z języka.

### Nawigacja

- konto własnej sprawy bez ukończonego minimum wraca do onboardingu;
- pilny alert nie jest ukryty przez obowiązkowość onboardingu;
- helper/lawyer korzysta z oddzielnej ścieżki;
- użytkownik może zapisać i wrócić później;
- ustawienia profilu pozwalają poprawić odpowiedzi bez ponownego „ukończenia” całego procesu.

### Testy

- wszystkie cztery główne flow;
- recently released overlay;
- helper nie widzi pytań osobistych;
- język, imię i nazwisko nie są pytane ponownie;
- browser back/refresh nie gubi zapisu serwerowego;
- brak JS albo błąd zapisu daje bezpieczny recovery komunikat;
- 360 px, klawiatura, 200% zoom, długie tłumaczenia i RTL.

## Slice 3 — profilowy Document Inbox

### Schemat

Dodać:

- `document_upload_sessions`;
- `document_assets`;
- statusy assetów;
- hash SHA-256;
- retention metadata;
- relację asset → profil;
- opcjonalną późniejszą relację asset → case.

### API

- rozpoczęcie sesji;
- przesłanie pojedynczego assetu w sesji;
- listowanie stanu;
- zakończenie albo przerwanie;
- retry konkretnego assetu;
- jawne usunięcie;
- brak wymaganego `caseId` i kategorii użytkownika;
- per-account i per-profile rate limits;
- idempotency key dla ponowionego uploadu.

### Ograniczenia pierwszej wersji

- PDF/JPEG/PNG/WEBP zgodnie z content sniffing;
- zachowujemy limit pojedynczego pliku 12 MB, chyba że Product Owner zatwierdzi zmianę;
- limit całej sesji jest konfiguracyjny;
- co najmniej 60 assetów w jednej lub wielu partiach;
- pliki niedokończone mają jawny retention policy.

### Bezpieczeństwo

- auth z sesji serwera;
- R2 object key tworzony wyłącznie przez serwer;
- original filename nie jest ścieżką;
- quarantine/processing state;
- malware scanning jako obowiązkowy gate przed preview/OCR, jeśli dostępna infrastruktura; do czasu wdrożenia preview jest wyłączony dla nieprzetworzonych plików;
- preview poza app origin albo jako wymuszony download z sandbox CSP;
- brak treści w logach;
- rozmiar, typ i magic bytes sprawdzane przed zapisem/analizą.

### Testy

- 60 zdjęć w partiach;
- retry po 5xx;
- duplikat tego samego assetu;
- rozmiar i fałszywy MIME;
- uszkodzony plik;
- przerwana sesja;
- cross-profile IDOR;
- odwołany dostęp;
- niepełna partia nie znika.

## Slice 4 — bundle i kompletność

### Schemat

Dodać:

- `document_bundles`;
- `document_bundle_pages`;
- wersję automatycznej propozycji grupowania;
- ręczne korekty i audyt;
- status kompletności.

### Logika

- heurystyki i model proponują grupy;
- nazwa pliku nie jest źródłem klasyfikacji;
- detekcja page numbers, title, authority, case number i osoby;
- koperta/dowód doręczenia osobnym bundle z relacją do decyzji;
- wykrycie możliwej innej osoby;
- brak strony jako warning, nie automatyczny błąd blokujący przechowywanie;
- możliwość połączenia, rozdzielenia i zmiany kolejności.

### Testy

- 60 zdjęć i kilka dokumentów;
- dwa dokumenty tego samego organu;
- powtórzona strona;
- braki 2/8 i 7/8;
- koperta w środku zbioru;
- dokument małżonka;
- OCR bez numeracji;
- manual correction zachowuje originals.

## Slice 5 — rozszerzona analiza dokumentu

### Katalog

Rozszerzyć `DOCUMENT_TYPES` według konceptu. Katalog musi być wersjonowany. `unknown` pozostaje normalnym wynikiem.

### Wynik analizy bundle

Każde pole:

- wartość;
- literalny fragment źródła;
- asset/page reference;
- confidence;
- warning;
- requires review.

Nie zapisujemy jednego płaskiego, „pewnego” JSON jako stanu prawnego.

### Zabezpieczenia

Zachować i rozszerzyć:

- prompt-injection boundary;
- structured output schema;
- maksymalny tekst/model input;
- timeout;
- retry budget;
- model/provider version;
- koszt i trace bez treści dokumentu;
- fallback do OCR-only.

### Testy

- prompt injection w dokumencie;
- niepewna data;
- data decyzji kontra doręczenie;
- różne numery spraw;
- decyzja return + dokument ochrony;
- kolejny wniosek;
- model failure;
- oversized OCR;
- provider unavailable.

## Slice 6 — mapa postępowań i osi czasu

### Schemat

Dodać:

- `proceeding_candidates`;
- `proceeding_identifiers`;
- `procedural_events`;
- relacje bundle/observation/event/proceeding;
- statusy review i confidence.

### Rekonstruktor

Nowy moduł domenowy, np. `lib/case-reconstruction.ts`, który:

- przyjmuje wyłącznie strukturalne obserwacje;
- nie czyta bezpośrednio surowych plików;
- tworzy kandydatów równoległych postępowań;
- jest deterministyczny dla reguł pewnych;
- używa modelu tylko do propozycji wymagających review;
- nie zmienia istniejących `portal_cases` bez zatwierdzenia.

### Minimum rozpoznawanych proceeding types

- protection_first;
- protection_subsequent;
- application_not_accepted;
- return;
- detention;
- dublin;
- refugee_board_appeal;
- administrative_court;
- humanitarian;
- tolerated;
- unknown.

### Testy

- jedna procedura;
- ochrona + detention;
- ochrona + return;
- kolejny wniosek + return;
- release z detention i trwająca ochrona;
- dwa organy / dwa numery;
- konflikt deklaracji i dokumentu;
- nowy dokument supersede starego wniosku, ale nie kasuje historii.

## Slice 7 — legal rule registry i action candidates

### Schemat / pliki

Pierwsza wersja może być kontrolowanym repozytoryjnym katalogiem TypeScript/JSON z parity i source tests. Reguły nie powinny być edytowalne z publicznego UI.

Dodać:

- stable rule keys;
- source IDs z istniejącego registry;
- effective dates;
- input predicates;
- required evidence;
- output message keys;
- action candidate keys;
- risk/review level;
- tests pozytywne i negatywne.

### Pierwszy bezpieczny zestaw

- nieznany status → zbierz dokumenty / review;
- brak pełnej decyzji → dodaj brakujące strony;
- brak danych doręczenia → ustal doręczenie;
- oczekiwanie na pierwszy wywiad → rozpocznij przygotowanie;
- wygasający ID jako niepotwierdzony kandydat;
- brak/przerwanie wypłat poza ośrodkiem → diagnostyka;
- detention → zawsze R3 review;
- decyzja negatywna / return / odmowa przyjęcia → zawsze R3 review.

Nie aktywować automatycznych środków zaskarżenia ani potwierdzonych terminów w pierwszym slice rule engine.

## Slice 8 — kolejka review

### Role

- R1: wyznaczona osoba operacyjna po szkoleniu;
- R2: zweryfikowany case worker/prawnik według polityki;
- R3: prawnik/specjalista z jawnym assignment.

Zakres zostanie zatwierdzony przez Product Ownera.

### UI reviewera

- powód wejścia do kolejki;
- ryzyko i termin/niepewność;
- dokumenty i kompletność;
- proponowane observations/events/proceedings;
- reguły uruchomione przez system;
- approve/correct/reject;
- obowiązkowy powód korekty;
- preview prostego komunikatu dla osoby;
- brak możliwości wysyłki pisma z tego ekranu.

### Testy

- reviewer bez dostępu do profilu nie widzi treści;
- assignment i organization context;
- revoke podczas otwartego review;
- dwa review nie nadpisują się bez optimistic concurrency;
- audit aktora, czasu, starej i nowej wartości;
- R1 nie zatwierdza R3.

## Slice 9 — gabinet i next action

### Home

Zastąpić generyczne wejście kolejnością:

1. alert;
2. one next action;
3. brakujące dane;
4. mapa sytuacji;
5. processing/review;
6. ID validity;
7. aktywność.

### Status provenance

Każdy ważny status ma etykietę źródła i confidence, bez ujawniania surowej treści dokumentu na home.

### Case creation

Dopiero zatwierdzony proceeding/action candidate może:

- utworzyć nową `portal_case`;
- powiązać z istniejącą;
- dodać task/checklistę;
- zaproponować deadline candidate.

Operacje mają być idempotentne.

### Testy

- empty/new account;
- documents processing;
- needs review;
- one action dominance;
- kilka równoległych proceedings;
- denied/revoked collaboration;
- no sensitive notification preview;
- 360 px/keyboard/RTL.

## Slice 10 — pilot, monitoring i rollback

### Pilot

- staging z syntetycznymi dokumentami;
- controlled pilot tylko po independent security review upload/OCR/access;
- ograniczona liczba profili;
- ręczny przegląd wszystkich klasyfikacji;
- sampling również klasyfikacji nieeskalowanych, aby mierzyć false negatives;
- jasna ścieżka zgłoszenia błędu przez użytkownika/reviewera.

### Monitoring

Bez treści spraw:

- liczba uploadów i błędów;
- wielkość/latency;
- statuses OCR/classification;
- liczba review i czas oczekiwania;
- duplicate/conflict counts;
- koszt per operation;
- auth denials i anomalie;
- malware detections;
- storage/queue pressure.

### Rollback

- feature flag dla nowego onboardingu;
- stary profil i sprawy pozostają czytelne;
- migracje wyłącznie additive w pierwszym wydaniu;
- wyłączenie OCR nie blokuje dokumentów ani ręcznego review;
- wyłączenie reconstruction engine nie usuwa observations/assets;
- żadna operacja rollback nie usuwa oryginalnych dokumentów.

## 5. Mapa plików implementacji

Przewidywane obszary zmian:

### Dane

- `db/schema.ts`;
- `db/portal.ts` lub wydzielenie modułów domenowych;
- nowe migracje Drizzle bez przepisywania starych migracji;
- type definitions dla observations/assets/bundles/proceedings/reviews.

### API

- `app/api/portal/onboarding/situation/route.ts`;
- `app/api/portal/profile/documents/session/route.ts`;
- `app/api/portal/profile/documents/asset/route.ts`;
- `app/api/portal/profile/documents/bundle/route.ts`;
- `app/api/portal/profile/reconstruction/route.ts`;
- `app/api/portal/review/...`;
- kompatybilność istniejącego case-document API.

### Domena

- `lib/onboarding-v118.ts`;
- `lib/document-bundling.ts`;
- `lib/document-analysis.ts` — rozszerzenie, nie obejście istniejących zabezpieczeń;
- `lib/case-reconstruction.ts`;
- `lib/legal-rule-registry.ts`;
- `lib/review-policy.ts`.

### UI

- nowy onboarding route/component;
- profile-level Document Inbox;
- upload manager;
- reviewable reconstruction summary;
- account home;
- reviewer queue;
- profile settings/history.

### Content

- stabilne klucze w locale packach;
- polski jako pełny pierwszy język chronionego flow;
- struktura gotowa na Arabic/RTL;
- parity tests.

### Testy

- unit tests domenowe;
- route/auth integration;
- D1 migration tests;
- document security tests;
- rendered HTML/accessibility checks;
- idempotency/concurrency;
- end-to-end synthetic flow.

## 6. Ryzyka techniczne i odpowiedzi

| Ryzyko | Odpowiedź |
|---|---|
| Zbyt duży zakres jednego release | pionowe slice’y za feature flagą; merge tylko po coherent checkpoint |
| D1 przy dużej liczbie assets/events | indeksy, paginacja, archiwizacja metadata; pliki wyłącznie w R2 |
| R2/AI chwilowo niedostępne | trwały asset status, retry i manual fallback |
| 60 zdjęć przeciąża request | osobne requesty per asset, sesja, concurrency limit |
| OCR kosztuje za dużo | dedupe hash, budżet, model routing, brak ponownej analizy bez zmiany wersji |
| AI błędnie łączy strony | propozycja + correction UI; originals immutable |
| Reviewer bottleneck | poziomy R1–R3, kolejki, SLA i mierzenie czasu; brak fałszywej automatyzacji |
| Reguła prawna się zmienia | effective dates, source registry, disable switch i test expiry |
| Dane wyciekną w UI/logu | minimal data, secure preview/download, structured safe logging |
| Stary portal przestanie działać | additive migrations, compatibility adapters i rollback flag |

## 7. Release gates

### Gate A — produkt

- koncepcja i scope zatwierdzone;
- wszystkie otwarte decyzje mają właściciela;
- teksty flow zaakceptowane po polsku;
- jeden next action dla każdego stanu.

### Gate B — prawo

- pierwsze aktywne reguły zatwierdzone;
- źródła i effective dates sprawdzone;
- wszystkie R3 ścieżki kończą się review, nie automatycznym działaniem;
- deadline candidates nie są confirmed deadlines.

### Gate C — security

- threat model upload/OCR/review;
- negative authorization suite;
- file isolation/content sniffing/malware strategy;
- retention i delete policy;
- independent review przed realnymi danymi wysokiego ryzyka.

### Gate D — jakość

- migracje i rollback sprawdzone;
- pełny `npm test`;
- 360 px, keyboard, 200% zoom, long strings, RTL;
- weak/offline upload recovery;
- no production data in fixtures/logs.

### Gate E — pilot

- named on-call owner;
- reviewer capacity;
- incident/rollback path;
- synthetic and limited pilot dataset;
- false-positive i false-negative review plan.

## 8. Zalecana kolejność po zatwierdzeniu

Najmniejszy bezpieczny start implementacyjny:

1. Slice 1 — provenance/unknown;
2. Slice 2 — onboarding bez masowego uploadu, z existing single-document fallback;
3. Slice 3 — profile-level multi-upload;
4. Slice 4–5 — bundles i analiza;
5. Slice 6 — proceeding reconstruction;
6. Slice 8 — review queue;
7. Slice 7 — pierwsze zwalidowane reguły;
8. Slice 9 — docelowy gabinet;
9. Slice 10 — pilot.

Nie rozpoczynać od „inteligentnego AI interview” ani pełnego automatycznego rule engine. Najpierw muszą istnieć provenance, dokumenty, niepewność, review i prawidłowy model równoległych postępowań.
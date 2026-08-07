# AzylGo v1.18 — zatwierdzony kontrakt wydania

Status: **zatwierdzone przez Product Ownera 7 sierpnia 2026**  
Zakres: onboarding sytuacji osoby, Document Inbox i rekonstrukcja mapy postępowań  
Punkt wyjścia: `main` po v1.17.5

## 1. Cel

v1.18 nie jest zwykłą ankietą profilową. Jest pierwszym etapem budowania rzeczywistego obrazu sprawy osoby.

Po rejestracji AzylGo ma:

1. ustalić minimalny kontekst bezpieczeństwa, pobytu i procedury;
2. pozwolić dodać wszystkie dostępne dokumenty bez wymagania znajomości ich nazwy;
3. rozdzielić deklarację osoby, treść dokumentu, OCR/AI, wniosek systemu i fakt zatwierdzony przez człowieka;
4. zrekonstruować roboczą mapę równoległych postępowań;
5. wykryć braki, konflikty, możliwe terminy i elementy wymagające weryfikacji;
6. pokazać jedną najważniejszą następną czynność;
7. skierować wysokoryzykowną ocenę do właściwego poziomu human review.

## 2. Zatwierdzone decyzje

1. Wszystkie cztery główne flow należą do v1.18:
   - detention + wniosek o ochronę nie został przyjęty;
   - detention + osoba jest w procedurze ochrony;
   - osoba na wolności + jest w procedurze ochrony;
   - osoba na wolności + poza procedurą, wniosek nieprzyjęty albo status nieznany.
2. Niedawne zwolnienie z detention jest nakładką bezpieczeństwa i potrzeb praktycznych na profil osoby na wolności, a nie odrębnym statusem prawnym.
3. Ostatni dokument tożsamości jest silnie zalecany, lecz można jawnie zaznaczyć: brak dokumentu, zabrano, zgubiono albo dodam później.
4. Początkowy limit sesji uploadu wynosi 100 plików i 500 MB łącznie, z zachowaniem limitu 12 MB na pojedynczy plik do czasu osobnej zmiany technicznej.
5. Niedokończona sesja uploadu jest przechowywana 7 dni, po czym może zostać usunięta po jasnym uprzedzeniu użytkownika.
6. Review:
   - R1 — przeszkolony pracownik operacyjny;
   - R2 — zweryfikowany case worker albo prawnik;
   - R3 — prawnik.
7. Detention, return, Dublin, kolejny wniosek, nieprzyjęcie wniosku i niepewny/pilny termin są human-review-first i co do zasady wymagają R3 przed komunikatem o skutku prawnym.
8. Pobyt humanitarny i pobyt tolerowany są w v1.18 kandydatami workflow wymagającymi R3, nie automatyczną rekomendacją.
9. Proste niskoryzykowne procesy, np. zmiana adresu, nie muszą czekać na pełną rekonstrukcję dossier.
10. Pierwsze uruchomienie odbywa się na staging, następnie w kontrolowanym pilocie.
11. Flow dotyczące nieprzyjęcia wniosku nie wchodzi do realnego pilota bez zapewnionej kolejki R3 i właściciela operacyjnego.
12. Implementacja powstaje w osobnych pull requestach według pionowych slice’ów, nie w jednym dużym PR.
13. Każda reguła prawna ma wersję, źródło, datę sprawdzenia, effective dates, warunki wejściowe i poziom review.
14. Właściciel aktualizacji legal rule registry musi być wskazany przed aktywacją reguł w pilocie.
15. Brak wiedzy jest pełnoprawnym stanem. `Nie wiem` nigdy nie jest automatycznie mapowane na `nie`.

## 3. Zasady prawne i danych

- Jedna osoba może mieć wiele równoległych postępowań.
- Detention nie jest etapem procedury ochrony.
- Pierwszy i kolejny wniosek są odrębnymi sytuacjami.
- Ostateczność, prawomocność i wykonalność nie są synonimami.
- Data dokumentu, data doręczenia, odbiorca doręczenia i data faktycznego zapoznania się są osobnymi zdarzeniami.
- Brak dokumentu nie oznacza braku zdarzenia.
- Dokument może być niepełny, stary, dotyczyć innej osoby, zostać uchylony, zmieniony albo zastąpiony.
- OCR/AI jest propozycją ekstrakcji i klasyfikacji, nie źródłem prawdy.
- Konflikt źródeł zwiększa poziom review; system nie rozstrzyga go po cichu.
- Wywiad AI wydobywa i porządkuje fakty osoby. Nie tworzy historii i nie „dopasowuje” narracji do oczekiwanego wyniku prawnego.
- Reguła wysokiego ryzyka tworzy action candidate. Nie wysyła automatycznie pisma i nie wydaje ostatecznej opinii prawnej.

## 4. Document Inbox

Document Inbox działa na poziomie profilu, zanim system zna właściwą sprawę.

Użytkownik może dodać:

- jeden PDF;
- wiele plików;
- pojedyncze fotografie;
- dziesiątki fotografii w partiach;
- dokumenty w przypadkowej kolejności;
- dokumenty, których nazwy nie zna.

System ma:

- zachować oryginały bez modyfikacji;
- pozwolić wznowić upload;
- nie wymagać ręcznego wyboru kategorii przed uploadem;
- wykrywać duplikaty bez automatycznego usuwania;
- proponować grupy stron i ich kolejność;
- umożliwić rozdzielenie lub połączenie grup przez człowieka;
- sprawdzać numerację, brak stron, pouczenia, koperty i załączniki;
- wykrywać możliwość, że dokument dotyczy innej osoby lub członka rodziny;
- usuwać zbędne EXIF z bezpiecznych preview, zachowując kontrolowany dostęp do oryginału;
- pokazywać oddzielnie stany: zapisano, przesłano, rozpoznano, przeanalizowano, sprawdzono, udostępniono, wysłano.

## 5. Model rekonstrukcji

Docelowy łańcuch:

```text
konto
→ onboarding sytuacji
→ obserwacje profilowe
→ Document Inbox
→ assets i bundles
→ OCR / ekstrakcja pól
→ observations z provenance i confidence
→ proceeding candidates i oś czasu
→ rule/action candidates
→ human review
→ potwierdzona mapa spraw
→ jeden next step, zadania, terminy i właściwe workflow
```

Istniejące `portal_cases` pozostają obiektami pracy. Nie są jedynym źródłem pełnego stanu prawnego osoby.

## 6. Gabinet osoby

Gabinet ma pokazywać:

1. pilny realny alert, jeśli istnieje;
2. jedną kartę „Co zrobić teraz”;
3. brakujące informacje lub dokumenty wymagane od osoby;
4. prostą mapę aktywnych postępowań;
5. status przetwarzania dokumentów;
6. ostatni dokument tożsamości i datę ważności, jeśli potwierdzone;
7. stan review prawnika lub zespołu;
8. możliwość dodania nowego dokumentu albo zmiany odpowiedzi.

Pełna ontologia, konflikty techniczne i confidence per field są widoczne przede wszystkim reviewerowi, nie jako prawniczy dashboard użytkownika.

## 7. Automatyzacja i review

### Automatyzacja dozwolona

- upload i przechowywanie;
- OCR;
- proponowanie bundle;
- klasyfikacja typu dokumentu;
- ekstrakcja organu, numeru, dat i oznaczeń;
- kontrola kompletności;
- wykrywanie konfliktów;
- tworzenie pytań o brakujące dane;
- techniczne podsumowanie dossier;
- niskoryzykowne task/checklist candidates.

### Tylko jako candidate

- etap postępowania;
- pierwszy lub kolejny wniosek;
- status decyzji powrotowej;
- relacja postępowania ochronnego i powrotowego;
- środek zaskarżenia;
- podstawy zwolnienia z detention;
- alternatywne środki;
- pobyt humanitarny lub tolerowany;
- termin prawny.

### R3 przed komunikatem o skutku prawnym

- detention;
- deportation / return;
- Dublin;
- nieprzyjęcie wniosku;
- kolejny wniosek;
- decyzja negatywna i środek odwoławczy;
- termin niepewny, bliski albo możliwie przekroczony;
- art. 2/3 EKPC, tortury, zdrowie, samobójstwo lub bezpośrednie ryzyko ciężkiej szkody.

## 8. Plan wdrożenia

1. Provenance, confidence i stan `unknown`.
2. Obowiązkowy onboarding sytuacji osoby.
3. Profilowy Document Inbox i sesje multi-upload.
4. Bundles, strony i wznowienie uploadu.
5. Rozszerzony OCR i field observations.
6. Proceeding candidates i procedural timeline.
7. Wersjonowany legal rule registry.
8. Review queue R1/R2/R3.
9. Nowy gabinet osoby.
10. Staging, testy bezpieczeństwa, pilot i rollback.

Każdy slice ma własny PR, testy negatywnej autoryzacji i feature flag tam, gdzie funkcja może wpływać na wysokie ryzyko.

## 9. Materiały szczegółowe

Dokumenty pozostające częścią zatwierdzonego kontraktu:

- `docs/release-v1.18-concept.md` — pełna specyfikacja produktu i flow;
- `docs/release-v1.18-legal-validation-matrix.md` — matryca prawna i źródła;
- `docs/release-v1.18-implementation-plan.md` — plan techniczny;
- `docs/release-v1.18-challenge-review.md` — przegląd prawny, produktowy, UX, security, AI, operacji i kosztów.

## 10. Granice

Zatwierdzenie konceptu nie jest zgodą na deployment produkcyjny. Każdy slice może zostać zaimplementowany i przetestowany, ale publikacja, migracja produkcyjna, aktywacja wysokoryzykownej reguły i uruchomienie pilota wymagają osobnego checkpointu zgodnego z planem wydania.

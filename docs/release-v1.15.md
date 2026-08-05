# AzylGo v1.15 — rejestr źródeł i kontrola człowieka

Data wydania: 5 sierpnia 2026

## Zakres

- Wszystkie źródła urzędowe używane w publicznych i chronionych modułach mają
  jeden rejestr z identyfikatorem, organem, adresem, datą sprawdzenia, właścicielem
  przeglądu i częstotliwością ponownej weryfikacji.
- Navigator PL/AR, pomoc praktyczna, pisma ogólne, świadczenia, detencja i
  negatywna decyzja odwołują się do tego samego rejestru zamiast powielać adresy.
- Negatywna decyzja i detencja pokazują obowiązkową kontrolę człowieka przed
  działaniem prawnym.
- Moduł świadczeń pokazuje osobną kontrolę danych przed wysłaniem dokumentu.
- Polityka OCR/AI pozostaje obowiązkowo human-review-only i ma przypisane źródło.

## Zasada publikacji

Zmiana tekstu prawnego lub safety, źródła, reguły terminu albo działania wysokiego
ryzyka wymaga aktualizacji rejestru i testu polityki. Brak źródła lub daty przeglądu
blokuje wydanie.

## Poza zakresem

- automatyczne pobieranie i porównywanie treści urzędowych stron;
- samodzielna akceptacja AI jako porady prawnej;
- zastąpienie prawnika w odwołaniu, detencji, deportacji lub niepewnym terminie.

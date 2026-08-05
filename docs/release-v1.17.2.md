# AzylGo v1.17.2 — prosty wybór roli przy rejestracji

Data wydania: 5 sierpnia 2026

## Zakres

- rejestracja ma dwa główne sposoby korzystania: własna sprawa albo pomoc innej osobie;
- prawnik, pełnomocnik i osoba pomagająca korzystają z jednego wspólnego wejścia;
- po wybraniu pomocy innej osobie formularz pyta, czy użytkownik jest prawnikiem,
  pełnomocnikiem, czy pomaga bez pełnomocnictwa;
- formularz jasno informuje, że sam wybór roli nie otwiera cudzej sprawy;
- rzeczywisty dostęp nadal wymaga osobnego połączenia z konkretną osobą.

## Granice techniczne

- prawnik zachowuje istniejącą rolę `lawyer`;
- pełnomocnik i osoba pomagająca korzystają z bezpiecznego trybu `helper`, a zakres
  uprawnień wynika z dostępu do konkretnego profilu;
- zmiana nie wymaga migracji bazy danych.

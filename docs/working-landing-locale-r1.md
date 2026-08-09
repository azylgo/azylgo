# Working brief: landing language handoff R1

## Scope

This brief covers only the active V2 entry route: public landing, registration and sign-in handoff. It does not add the future admin panel, the expanded account workspace or post-review behavior.

## User and job

The primary user is a person opening AzylGo on a phone, possibly under stress and using a shared device. The page must choose a supported language without asking an unnecessary question, or stop at a clear language picker when the device language is unsupported. The primary action is account creation; sign-in is secondary.

## Resolution and persistence

1. A valid signed saved choice wins.
2. Otherwise a supported browser or operating-system preference is used.
3. Otherwise the page uses English and requires an explicit choice.
4. The query `pickLanguage=1` always requires an explicit choice. This is the detention-session return path.
5. A choice is saved through the same signed, HTTP-only locale cookie endpoint used by authentication.
6. Registration and sign-in links always carry `lang` so the handoff remains correct even if cookie storage is unavailable.

The selector uses the 13 agreed locales from `lib/azylgo-locale.ts`. It shows native and English language names and no flags.

## Interface and states

The active landing is intentionally small: product identity, one account-creation action, sign-in, language control and a three-point account-start explanation built from the reviewed authentication copy. Legacy professional and future-workspace promotion is not part of this release entry.

Applicable states are:

- resolved supported locale;
- unsupported locale with blocking picker;
- forced picker after detention expiry;
- best-effort signed-cookie save failure with the chosen language retained in the URL and current page;
- left-to-right and right-to-left presentation.

No case data, identity data, document data or analytics values are read or exposed on this page.

## Accessibility and mobile

The picker is a dedicated blocking page, not an overlay, so keyboard focus cannot escape into hidden content. It uses native radio controls and a native select after confirmation. Targets are at least 44 px, long names wrap, RTL uses logical layout properties, and the page collapses to one column at 360 px. The document `lang` and `dir` values follow the resolved locale and are updated after a client-side language change.

## Validation

Focused tests cover the exact locale set, unsupported-device fallback, no-flag labels, forced-picker semantics, language-preserving auth links, signed-cookie endpoint wiring and document direction wiring. Full release validation remains the parent V2 task's final checkpoint.

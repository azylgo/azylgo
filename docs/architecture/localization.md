# Localization architecture

AzylGo has one locale contract. The supported product locales are declared in
`lib/azylgo-locale.ts`; the first safe runtime fallback is English. Locale
selection is resolved in this order: an explicit supported locale, the signed-in
preference, the signed locale cookie, `Accept-Language`, then English.

Runtime fallback is a safety net for damaged or stale input. It is not release
evidence. A production candidate must contain every translation required by its
catalog declaration before it can build or deploy.

## Catalog types

Every user-facing string belongs to one of three explicit catalog types.

### Global catalogs

Global surfaces are available in all supported product locales. English is the
canonical key and placeholder schema. Every other locale must have the exact
same semantic keys and placeholders, with non-empty translated values.

This includes the public landing, authentication and authentication mail,
account-mode choice, account chrome and home, core onboarding and document
intake, detention safety UI, account deletion, and translated capability
boundaries.

### Capability-limited catalogs

A capability may declare fewer reviewed languages when legal or procedural
content is not yet safe in every language. The supported set is part of the
capability contract, not an implicit fallback:

- Life → Law guided questions: Polish, English, Ukrainian and Russian;
- Navigator: Polish and Arabic;
- the legacy helper/legal workspace: Polish until its content is migrated.

An unsupported product locale must see a global translated boundary with an
explicit language choice. It must never enter the capability by silently
switching to Polish or English.

### Fixed-language catalogs

Some official Polish legal documents and historically filed text are Polish by
definition. Their strings still use semantic keys in an explicitly fixed Polish
catalog and render with `lang="pl"`. The surrounding navigation, actions and
language notice remain global UI in the user's locale. Fixed language is a
declared document property, not fallback behavior.

## Code contract

- Components request semantic keys; they do not carry translated prose in JSX,
  accessible names, titles or placeholders.
- A global catalog getter uses the shared resolver in `lib/i18n.ts`.
- Canonical English keys must always exist. Missing localized values can fall
  back to English at runtime only as damage containment.
- API failures exposed to UI use stable problem codes and optional parameters;
  clients translate those codes. Logs may contain safe technical diagnostics,
  but server prose is not presented as localized UI.
- Machine values, URLs, legal identifiers and the `AzylGo` brand are not
  translations and remain structural constants.

## Blocking release check

`npm run check:i18n` runs before expensive build work in local release checks,
pull-request validation and production promotion. It rejects:

- a missing or extra locale or semantic key;
- missing English source text;
- empty translations or placeholder drift;
- user-facing non-English values copied from English, except a narrow registry
  of genuinely language-invariant values;
- user-facing prose embedded directly in rendered JSX or accessible attributes.

The check has no grandfathered list of untranslated UI. A new locale or key is
therefore incomplete until all required global translations ship in the same
candidate.

## Adding or changing copy

1. Choose a semantic key based on meaning, not on the English sentence.
2. Add or change the English source value.
3. Update every locale required by that catalog, preserving placeholders.
4. Render only the key from the component.
5. Run the focused localization check. The complete release gate is reserved
   for the coherent candidate.

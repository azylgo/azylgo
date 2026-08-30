# AzylGo language packs

All user-facing interface and document copy belongs to a declared global,
capability-limited or fixed-language catalog. Components use stable object paths
such as `auth.form.password` or `negativeDecision.appeal.opening`; database and
workflow catalogs keep stable machine keys such as `negative_decision` and
`delivery_date`. The full contract lives in
[`docs/architecture/localization.md`](../../docs/architecture/localization.md).

To add a language:

1. Add the locale metadata to the canonical product-locale registry in
   `lib/azylgo-locale.ts`.
2. Translate every global catalog from the canonical English key schema without
   renaming keys or changing placeholders.
3. Add the locale to each capability only when that content has been reviewed in
   the language; otherwise retain its translated global boundary.
4. Run `npm run check:i18n`. Missing, extra, empty, placeholder-mismatched or
   copied-English UI blocks pull requests and production promotion.

Do not branch component copy by language. Interpolation uses named placeholders
(`{date}`, `{count}`), and layout uses CSS logical properties so RTL does not
require a second stylesheet. English is the runtime safety fallback, never a
license to omit a required translation.


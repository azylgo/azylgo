# AzylGo language packs

All user-facing interface and document copy belongs to a locale pack. Components use stable
object paths such as `auth.form.password` or `negativeDecision.appeal.opening`; database and
workflow catalogs keep stable machine keys such as `negative_decision` and `delivery_date`.

To add a language:

1. Copy the Polish pack modules and translate values without renaming keys.
2. Compose the new pack and add one entry to `localeRegistry` in `index.ts` with its label,
   HTML language tag and `ltr` or `rtl` direction.
3. Run `npm test`. The locale parity test rejects a missing or extra key before release.

Do not branch component logic by language. Interpolation uses named placeholders (`{date}`,
`{count}`), and layout uses CSS logical properties so RTL does not require a second stylesheet.


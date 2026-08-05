# Content, localization and accessibility

AzylGo is used when people may be stressed, unfamiliar with Polish procedures, using a shared phone or reading in a non-native language. Copy and accessibility are part of the product's safety model.

## Content goal

After reading a screen, the person should know:

- what this is about;
- why it matters;
- what AzylGo knows and does not know;
- what to do next;
- what may happen after the action;
- where the information came from when it is consequential.

## Voice

AzylGo sounds:

- calm and direct;
- respectful and adult;
- practical, not bureaucratic;
- warm without false familiarity;
- certain only where the evidence is certain;
- serious without creating panic.

Use `Ty` consistently in user-facing Polish unless a legal quotation or generated official document requires formal language. Do not mix `Ty`, `Pan/Pani` and impersonal office language in the same product flow.

## Plain-language rules

- Start with the user's situation or action, not the name of an institution or legal concept.
- Use common words before legal terms.
- When a legal term is necessary, explain it immediately in ordinary language.
- Prefer active voice and short sentences.
- One sentence normally carries one instruction.
- Put conditions before the action when they change whether the action is safe.
- Use lists for steps and requirements, not for every paragraph.
- Avoid unexplained abbreviations.
- Do not require high literacy to understand button labels or errors.

### Examples

Prefer:

- `Sprawdź, do kiedy możesz złożyć odwołanie.`
- `Dodaj wszystkie strony decyzji, także puste.`
- `Nie znamy jeszcze dokładnego terminu. Pokaż decyzję prawnikowi dziś.`
- `Prawnik będzie mógł zobaczyć te trzy dokumenty.`

Avoid:

- `Dokonaj weryfikacji terminu wniesienia środka odwoławczego.`
- `Przedmiotowe braki formalne uniemożliwiają kontynuację.`
- `System przetworzył dane pomyślnie.`
- `Udostępnij zasoby interesariuszowi.`

## Content hierarchy

### Eyebrow or context label

Short location or status, not marketing filler.

Examples:

- `NEGATYWNA DECYZJA`
- `KROK 2 Z 4`
- `PILNY TERMIN`
- `DOKUMENT UDOSTĘPNIONY PRAWNIKOWI`

### Heading

State the question, result or task in the user's words.

Examples:

- `Kiedy odebrałeś(-aś) decyzję?`
- `Brakuje dwóch stron dokumentu.`
- `Zdecyduj, co prawnik może zobaczyć.`

### Lead

Explain why the information matters and what will happen next in one or two short paragraphs.

### Action label

Use a verb plus object or outcome.

Good:

- `Dodaj decyzję`
- `Sprawdź datę`
- `Wyślij zaproszenie`
- `Zapisz i wróć do sprawy`

Use `Dalej` only in a low-risk linear sequence where the next step is already obvious.

## Uncertainty and legal accuracy

Never turn incomplete information into a confident legal conclusion.

Use explicit confidence language:

- `Potwierdzone na podstawie dokumentu`
- `Data podana przez Ciebie`
- `Szacowany termin — wymaga sprawdzenia`
- `Nie mamy wystarczających informacji`
- `Prawnik jeszcze tego nie sprawdził`

When guidance depends on jurisdiction, procedure stage or date, state the condition.

Do not use:

- `Na pewno wygrasz`
- `Urząd musi zaakceptować`
- `To gwarantuje ochronę`
- `AzylGo zdecydowało`

Prefer:

- `Ten krok może być wymagany.`
- `Na podstawie podanych informacji najbardziej pilne jest…`
- `Sprawdź to z prawnikiem przed upływem terminu.`

## Sources and freshness

Consequential legal or procedural content should provide:

- source/institution;
- document or page title;
- link;
- relevant publication/update date when available;
- date AzylGo last checked it;
- scope or limitation when necessary.

User-facing source labels should be understandable:

- `Źródło: Urząd do Spraw Cudzoziemców`
- `Sprawdzone przez AzylGo: 3 sierpnia 2026`

Do not write `Aktualne` without a date.

## Dates, numbers and names

- Use localized date names: `12 sierpnia 2026` in Polish body copy.
- For consequential deadlines, show the absolute date; relative time is secondary.
- Include time and timezone when same-day cutoff matters.
- Avoid ambiguous numeric dates such as `08/12/26`.
- Format currency and numbers according to locale while preserving exact stored values.
- Let users enter names using their real script and diacritics.
- Do not force Western first-name/last-name assumptions where the form does not legally require them.
- Preserve original spelling in official documents; a transliteration may be a separate field with explanation.

## Error messages

An error message answers:

1. what happened;
2. where it happened;
3. how to fix it or what to do next;
4. whether data was saved.

Good examples:

- `Dodaj datę odbioru decyzji. Bez niej nie możemy oszacować terminu.`
- `Nie udało się wysłać pliku. Pozostałe dane są zapisane. Spróbuj ponownie.`
- `Ten plik ma 28 MB. Maksymalny rozmiar to 20 MB.`
- `Nie mogliśmy zapisać zmian z powodu braku połączenia. Zostaw tę stronę otwartą i spróbuj ponownie.`

Avoid:

- `Błąd 422`
- `Coś poszło nie tak`
- `Nieprawidłowa wartość`
- `Spróbuj ponownie` without explaining what failed.

Keep technical identifiers behind a details/copy control for support, not as the primary message.

## Success messages

Describe the result and next consequence:

- `Dokument zapisany. Nie został jeszcze udostępniony.`
- `Zaproszenie wysłane. Prawnik zobaczy sprawę dopiero po jego przyjęciu.`
- `Termin dodany. Przypomnimy Ci 7 dni i 1 dzień wcześniej.`

Avoid generic `Sukces!` and celebratory language for serious legal tasks.

## Privacy and permission copy

Use concrete statements.

Prefer:

- `Prawnik zobaczy podsumowanie sprawy i wybrane dokumenty.`
- `Możesz cofnąć dostęp w ustawieniach sprawy.`
- `Treść dokumentu nie pojawi się w powiadomieniu e-mail.`
- `Odpowiedzi z Navigatora znikną po odświeżeniu strony.`

Avoid:

- `Twoje dane są w 100% bezpieczne.`
- `Udostępnij wszystko.`
- `Kontynuując, akceptujesz…` for a choice that should be explicit.

## Notifications

Notification copy contains event, object and expected action.

Good:

- `Prawnik poprosił o brakującą stronę decyzji. Dodaj ją do 8 sierpnia.`
- `Nie udało się przetworzyć dokumentu „Decyzja”. Otwórz dokument i spróbuj ponownie.`
- `Jutro upływa zapisany termin. Sprawdź, czy odwołanie zostało wysłane.`

Do not expose names of procedures, document text or other sensitive details in lock-screen previews by default.

## Localization architecture

### Locale resolution

Use this priority:

1. explicit saved user choice;
2. supported language from browser/OS preferences;
3. product fallback, currently Polish unless product configuration changes.

A user must always be able to change language from a visible selector. Do not rely on automatic detection after the first choice.

### Selector labels

- Show each language in its own language: `Polski`, `English`, `Українська`, `Русский`, `العربية`.
- A short code may be used in the closed compact control.
- A flag may be an optional secondary cue, never the only label.
- Do not assume one language belongs to one country.
- Preserve the current route, form state and return destination when switching.

### Translation rules

- Translate meaning, not word order.
- Keep message keys semantic and independent of Polish grammar.
- Do not concatenate fragments to create sentences.
- Support pluralization, grammatical gender and variable order through complete localized messages.
- Avoid embedding styled HTML into translation strings unless there is a controlled rich-text pattern.
- Keep legal quotations separate from product explanation.
- Every new locale must pass key-parity checks and a human/content review for critical flows before being presented as complete.

### Text expansion

Design for at least 30–50% expansion over Polish/English labels.

- Buttons may wrap when needed; do not truncate the primary action.
- Navigation may adapt layout rather than ellipsize essential destinations.
- Cards and fields grow vertically.
- Avoid fixed-height headings and notices.

### Right-to-left support

- Set `dir` from locale metadata on the document or relevant root.
- Use logical CSS properties: `margin-inline`, `padding-inline`, `inset-inline`, `border-inline-start`.
- Mirror directional navigation icons when they mean forward/back.
- Do not mirror brand marks, document thumbnails, media controls or numbers merely for decoration.
- Keep mixed-script case numbers, email addresses and file names readable with appropriate bidi isolation.
- Test forms and generated document previews separately.

## Accessibility target

Aim for WCAG 2.2 AA behavior for the application and critical public flows. Accessibility is part of completion, not a later audit.

## Semantic structure

- One meaningful `h1` per page or primary view.
- Heading levels reflect hierarchy; do not choose them for font size.
- Use native buttons, links, inputs, fieldsets, legends, details and tables before custom roles.
- Landmarks (`header`, `nav`, `main`, `aside`, `footer`) must have clear purpose and labels where multiple exist.
- Lists are marked up as lists.
- Use `time` for machine-readable dates when practical.

## Keyboard

Every action must work without a pointer.

- Logical tab order follows visual and reading order.
- Focus is always visible.
- Custom selection cards use native controls or complete keyboard semantics.
- Menus, dialogs and disclosures follow expected keys.
- Closing a dialog/menu returns focus to its trigger.
- After navigation or a major step change, place focus at the new heading or error summary in a predictable way.
- Do not create keyboard traps.

## Focus

- Do not remove outlines without an equal or stronger replacement.
- Focus must be visible on light, dark, selected and critical surfaces.
- Use `:focus-visible` where appropriate without making mouse interaction the only visible state.
- Do not move focus unexpectedly while the user is typing.

## Forms and assistive technology

- Every control has a programmatic name.
- Required state is communicated in text and semantics, not only an asterisk/color.
- Hints and errors are associated using `aria-describedby` or native structure.
- Invalid state uses `aria-invalid` where appropriate.
- Grouped choices use `fieldset` and `legend`.
- Error summaries link to the affected fields.
- Live validation is restrained; do not announce errors before the user has had a chance to answer.
- Autocomplete values are used for common personal/contact fields.

## Dynamic content

- Use live regions only for meaningful asynchronous updates.
- Loading states announce what is happening when it lasts long enough to matter.
- Toasts do not steal focus.
- Urgent errors persist in the page and are not only announced once.
- Progress changes include text such as `Krok 3 z 5`.
- Newly added comments/tasks are announced without re-reading the entire page.

## Visual accessibility

- Essential text and controls meet contrast requirements in all states.
- Do not convey status by color alone.
- Text remains usable at 200% zoom and page layout at 400% zoom/reflow where applicable.
- Pointer targets are at least 44px in critical/mobile controls.
- Do not require precise dragging; provide buttons or keyboard alternatives.
- Do not put important instructions only on hover.
- Support high-contrast and forced-color behavior where practical.

## Motion and cognition

- Respect `prefers-reduced-motion`.
- Avoid flashing, pulsing and auto-advancing content.
- Keep one principal question or task visible at a time in stressful flows.
- Let users pause, save or return when the architecture permits.
- Preserve entered work after recoverable errors.
- Avoid timeout pressure; warn and provide extension before a security session expires.
- Keep language and terminology consistent across screens.

## Images, icons and alternatives

- Decorative images use empty alt text.
- Informative images have concise alternative text that communicates purpose, not visual detail.
- Document previews need a text/file-name alternative and an accessible download/open action.
- Icons accompanying text are normally hidden from assistive technology.
- Icon-only controls require an accessible name and visible tooltip/help, but unfamiliar critical actions should not be icon-only.

## Accessibility review for every changed flow

Check:

- keyboard completion;
- visible focus;
- screen-reader names and error relationships;
- 200% text zoom and narrow reflow;
- contrast in default, selected, disabled, warning and critical states;
- long localized strings;
- reduced motion;
- meaning without color or icons;
- sensible focus after errors, step changes and dialogs;
- no sensitive information in accessible labels outside the intended context.
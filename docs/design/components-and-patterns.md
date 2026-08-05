# Components and patterns

Components are product decisions, not just visual containers. Reuse an existing pattern when the user's task and risk are the same. Add a variant only when the meaning or behavior changes.

## Component contract

Every reusable component must define:

- purpose and appropriate use;
- content structure;
- default, hover, focus, active and disabled behavior;
- loading, empty, error and success behavior when relevant;
- keyboard and screen-reader behavior;
- mobile and long-text behavior;
- which semantic tokens it uses;
- what it must not be used for.

## Buttons

### Primary button

Use for the one action that advances or completes the current task.

- Route-blue background, white text.
- Verb-first, outcome-specific label: `Zapisz dokument`, `Wyślij prawnikowi`, `Sprawdź termin`.
- Do not use `Dalej` when the next result is consequential or surprising.
- Show an inline progress indicator while processing and prevent duplicate submission.
- Keep the label visible during loading where space permits: `Zapisywanie…`.

### Secondary button

Use for a useful alternative that does not advance the main path.

- Neutral surface or outline.
- Examples: `Zapisz wersję roboczą`, `Pobierz kopię`, `Wróć do sprawy`.
- It must not visually compete with the primary action.

### Tertiary/text action

Use for low-emphasis navigation or reversible utility actions.

- Clear link styling or strong text with a visible focus state.
- Examples: `Pokaż źródła`, `Edytuj`, `Zacznij od nowa`.
- Do not use plain gray text that looks non-interactive.

### Destructive action

Use for deletion, access revocation or irreversible removal.

- Separate it from routine actions.
- Use a precise consequence label such as `Usuń dokument na stałe`.
- Require confirmation when recovery is not possible.
- Red indicates the consequence; it does not replace the explanatory text.

## Links

- Internal navigation uses plain, task-oriented labels.
- Official/external sources include the source name and an external-link cue.
- File links include type and, when useful, size: `Decyzja.pdf · 2,4 MB`.
- Avoid raw URLs in user-facing copy.
- Do not open ordinary internal links in a new tab.
- Warn before an external link interrupts unsaved work.

## Status labels

A status label includes text and may include an icon.

Recommended vocabulary:

- `Nie rozpoczęto`
- `W toku`
- `Brakuje informacji`
- `Wymaga uwagi`
- `Pilne`
- `Gotowe`
- `Udostępniono`
- `Dostęp cofnięty`

Use short labels in lists and a fuller explanation in the detail view. Avoid vague terms such as `Aktywne` when the user needs to know what is active.

## Alerts and notices

### Informational notice

Use for context that changes understanding but not immediate action.

Structure:

1. descriptive heading;
2. one or two short sentences;
3. optional source or action.

### Privacy/trust notice

Use before collecting or sharing sensitive information.

State:

- what is collected;
- where it is stored or sent;
- who can access it;
- how the user can change or revoke access.

Do not use generic `Twoje dane są bezpieczne` without explaining the boundary.

### Warning

Use amber when delay or missing information may cause a problem but action is still available.

Include:

- what is uncertain or missing;
- the possible consequence;
- the safest next action.

### Critical alert

Use red only for immediate safety, critical failure or a genuinely urgent deadline.

Include:

- plain statement of the risk;
- exact date/time or immediate condition;
- the action to take now;
- emergency or professional contact when applicable;
- source/uncertainty when the alert depends on incomplete facts.

Never make a critical alert dismissible before the user has a safe path.

## Form fields

### Text input

- Persistent label above the field.
- Hint before the field when format is unfamiliar.
- Error beneath the field and connected with `aria-describedby`.
- Use appropriate `autocomplete`, input mode and type.
- Preserve entered data after error.

### Date input

- Use a localized date control when reliable, with a visible format hint.
- Store and calculate dates independently of presentation.
- For legal deadlines, display the final interpreted absolute date after entry.
- Never rely only on a calendar icon.

### Textarea

Use for narrative facts, not for data that should be structured.

- Explain what is useful to include.
- Give examples without pressuring the user to disclose unnecessary trauma.
- Allow resize and preserve line breaks.
- Avoid arbitrary short character limits; explain any real limit.

### Select

Use for a familiar choice set that is too long for visible radio options.

- Do not use a select for two or three important choices.
- Include a descriptive visible label.
- The first option must not masquerade as a valid value.

### File upload

Show:

- accepted file types and size limit before selection;
- privacy and sharing destination;
- upload progress;
- file name, type, size and preview availability;
- scan/processing state when relevant;
- clear retry and remove actions;
- what happens to the original file.

Never hide a failed upload behind a generic page error. Do not upload automatically to a lawyer or team member merely because the file was selected.

## Selection cards

Use when the choice benefits from a title plus explanation.

- Entire card is one accessible control.
- Title remains concise; explanation clarifies consequence.
- Selected state uses border, mark and programmatic state.
- Urgent options may carry an explicit `Pilne` label, not just red styling.
- Two columns may be used on desktop; collapse to one at mobile width.

Do not use selection cards for decorative navigation with no clear distinction between choices.

## Progress

Use progress when it helps the user estimate work or understand a multi-step procedure.

- Show `Krok 2 z 5` plus the current step name.
- Do not expose future answers or imply a legal result.
- Progress reflects completed user tasks, not arbitrary engagement.
- If the number of steps changes based on answers, describe progress as a phase rather than a misleading percentage.
- Permit safe back navigation and preserve answers.

## Deadline card

The deadline card is a high-priority AzylGo pattern.

Required content:

- purpose: what the deadline concerns;
- exact date in local language;
- relative time as secondary information;
- status: confirmed, user-entered or estimated;
- trigger event/date when known;
- source or calculation explanation;
- next action;
- escalation path when the date is uncertain.

The card becomes red only when urgency is real. A future date may remain neutral or amber depending on required preparation.

## Next-action card

Use on dashboards and case summaries.

Structure:

1. `Co zrobić teraz` heading;
2. one concrete action;
3. reason or consequence in one sentence;
4. due date/status when applicable;
5. one primary button.

Do not list five equal recommendations. Rank them and show the first safe action.

## Case summary

A case summary should answer:

- what this case is;
- current stage and confidence;
- latest important event;
- next action;
- nearest deadline;
- missing documents/information;
- who has access;
- last update.

Use a compact summary on lists and a fuller header in the case workspace. Avoid exposing sensitive narrative in global dashboards.

## Document card

Show:

- human-readable document name;
- file type and size;
- date added/issued when known;
- processing/review status;
- source: user, lawyer, organization or AzylGo-generated;
- who can access it;
- primary action such as `Otwórz`, `Uzupełnij`, `Sprawdź`;
- overflow menu for low-frequency actions.

Never identify documents only as `IMG_4837.jpg`. Offer a safe editable title while preserving the original file name in metadata.

## Generated document preview

Separate the printable document from the application chrome.

- Clearly label drafts and non-final documents.
- Show the data/source used to generate it.
- Provide review/edit before export or sending.
- Preserve conventional official-letter formatting inside the page, without making AzylGo appear to be the issuing authority.
- Export actions must state the output: `Pobierz PDF`, `Drukuj`, `Wyślij kopię prawnikowi`.
- Do not silently send when the user chooses to generate or download.

## Source block

Consequential guidance includes a source block with:

- source title and institution;
- direct link;
- publication/update date when available;
- date AzylGo last checked it;
- scope or jurisdiction if ambiguity is possible.

Place a short source link near the guidance and fuller metadata in an expandable section. Do not bury the only source at the bottom of a long page.

## Activity item

Use for case and collaboration history.

Show:

- person or system actor;
- action in plain language;
- object affected;
- absolute timestamp, with relative time as secondary;
- status or required response;
- link to the affected item.

Examples:

- `Marta Kowalska dodała komentarz do „Decyzja z 12 lipca”.`
- `AzylGo przypomniał o terminie odwołania.`
- `Dostęp kancelarii Nowak został cofnięty.`

System activity must not look like a human message.

## Collaboration and lawyer access

### Invite/access card

Before sending an invitation, show:

- who will receive access;
- role and permissions;
- which case and document scope is included;
- whether the person can download, comment, upload or edit;
- how access can be revoked;
- invitation expiry when used.

Use role labels understandable to the case owner:

- `Tylko podgląd`
- `Może komentować`
- `Może dodawać dokumenty`
- `Pełna współpraca w tej sprawie`

Avoid technical permission names.

### Shared-case banner

In a shared case, display:

- who currently has access;
- the current user's role;
- any pending invitation;
- the latest shared activity requiring attention;
- a link to manage access.

### Lawyer request

A lawyer/team member may request missing material. Present the request as a task with:

- requester identity;
- exact requested document or answer;
- reason when provided;
- due date when applicable;
- upload/reply action;
- privacy scope.

Do not style an internal request as an official legal order.

## Notifications

Notifications tell a person what changed and what to do, not merely that “something happened.”

Good structure:

- event: `Prawnik dodał komentarz`;
- object: `do decyzji z 12 lipca`;
- importance/deadline if relevant;
- action: `Przeczytaj komentarz`.

Use channels according to urgency and consent. A routine success belongs in-app; a real deadline may justify email/push/SMS when the product supports it. Never include sensitive case details in lock-screen text or email subject lines by default.

## Empty states

An empty state explains:

- what belongs here;
- why it may be useful;
- the first safe action;
- an alternative when the user cannot act now.

Example: `Nie masz jeszcze dokumentów w tej sprawie. Dodaj pierwsze pismo lub zapisz tę czynność na później.`

Do not use jokes or illustrations that trivialize the situation.

## Menus

- Primary actions remain visible; do not hide them in overflow menus.
- Overflow menus contain low-frequency actions such as rename, download copy, move or delete.
- Menu items use text, not icons alone.
- Destructive items are separated and labeled by consequence.
- Menus close on Escape and return focus to the trigger.

## Toasts and inline feedback

- Use inline feedback when the message belongs to a field, section or persistent task.
- Use a toast for brief confirmation that does not require a decision.
- A toast must not be the only place for an error, deadline or permission change.
- Success copy describes the completed action: `Dokument zapisany`, not `Sukces!`.
- Provide an undo action for reversible changes when technically trustworthy.

## Component anti-patterns

Do not create:

- five visually different primary buttons;
- pills for every metadata value;
- generic `card` variants with no semantic purpose;
- icon-only controls for unfamiliar actions;
- spinners that replace all context;
- red badges for ordinary unread counts;
- success confetti;
- a chat bubble for system-generated legal guidance unless the interaction is genuinely conversational;
- permission controls that hide the exact sharing scope;
- document previews containing real sensitive data in public/demo surfaces.
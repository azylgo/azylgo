# States, motion and feedback

A screen is not complete when only the ideal loaded state is designed. AzylGo must remain understandable when data is missing, a connection is weak, a document fails or the user is blocked by a legal/safety condition.

## State inventory

For every data-driven component or flow, decide which of these states can occur:

- initial/not started;
- loading;
- saving or uploading;
- loaded/ready;
- empty;
- partial/incomplete;
- validation error;
- recoverable system error;
- offline or connection lost;
- blocked by missing information or permission;
- expired/session ended;
- success/completed;
- urgent or critical;
- archived/revoked/deleted.

Do not implement placeholder states that imply unsupported behavior.

## Initial state

The initial state explains what the person can do before showing an empty control shell.

Examples:

- before file selection: accepted formats, limit and privacy scope;
- before starting a case: what information is useful and what can be added later;
- before inviting a lawyer: permissions and what the recipient will see.

Do not start with a blank page containing only a button.

## Loading

### Principles

- Preserve context: keep the page title and the operation name visible.
- Use a spinner for a small local operation and a skeleton only when the final structure is stable and useful.
- Do not use skeletons for legal text, warnings or deadlines where false shapes can mislead.
- Announce loading to assistive technology when it lasts long enough to matter.
- Avoid replacing an entire page when only one panel reloads.

### Copy

Use specific labels:

- `Wczytujemy dokument…`
- `Sprawdzamy, czy zapisano zmiany…`
- `Przygotowujemy podgląd PDF…`

Avoid `Ładowanie…` when the object is known.

### Long-running operations

When processing can take more than a few seconds:

- explain what is happening;
- state that leaving is safe or unsafe;
- preserve the task in the background only when the architecture genuinely supports it;
- provide a retry or later return path;
- do not show an invented percentage.

## Saving and autosave

- Show local saving near the affected content, not as a global blocking overlay.
- Distinguish `Zapisywanie…`, `Zapisano` and `Nie zapisano`.
- If autosave fails, keep the user's content locally in the current view when possible and show a persistent retry action.
- Do not claim `Zapisano` until the authoritative store confirms it.
- When navigating away with unsaved changes, explain what will be lost and offer `Zostań` / `Opuść bez zapisywania`.

## Uploading and document processing

Separate these states:

1. selected locally;
2. uploading;
3. uploaded/stored;
4. processing or extracting;
5. processed;
6. needs user correction;
7. failed;
8. shared with another person.

Uploading is not the same as sharing or legal review.

Show per-file progress and error. A failure in one file must not silently cancel successful files.

## Empty

An empty state is helpful, not celebratory or blaming.

Required:

- what belongs here;
- why the area may be useful;
- one first action;
- alternative/no-action path when appropriate.

Examples:

- `Nie masz jeszcze terminów w tej sprawie. Dodaj termin z pisma albo poproś prawnika o sprawdzenie daty.`
- `Nie ma nowych próśb od prawnika. Wszystkie obecne zadania znajdziesz poniżej.`

Avoid `Tu jest pusto` and decorative jokes.

## Partial and incomplete

Use when the user has made progress but the result is not ready.

- State what is already complete.
- List only the missing items that block the next action.
- Distinguish optional from required.
- Provide the smallest next step.
- Preserve access to the draft.

Example:

`Wniosek jest zapisany jako wersja robocza. Dodaj datę odbioru decyzji i brakującą stronę, aby przygotować podgląd.`

## Validation error

- Put the message by the field and, for multiple errors after submit, provide an error summary.
- Preserve valid values and uploaded content.
- Move focus to the summary or first invalid field in a predictable way.
- Describe the correction, not the internal rule.
- Do not show red before the person interacts unless the error is already known from submitted data.

## Recoverable system error

Explain:

- which action failed;
- whether existing data is safe;
- what the user can try;
- an alternative route when retry is unsafe or repeatedly fails;
- a support/error reference behind a details control when useful.

Example:

`Nie udało się zapisać komentarza. Dokument i pozostałe zmiany są bezpieczne. Skopiuj tekst lub spróbuj ponownie.`

Avoid clearing the page or returning to a generic home screen.

## Offline and weak connection

- Detect and state loss of connection when it affects saving or loading.
- Keep already loaded content available when possible.
- Queue actions only when the system can guarantee ordering, conflict handling and user visibility.
- Never queue an irreversible send/share/delete without explicit, trustworthy design.
- Show `Nie zapisano` beside affected content.
- Offer a manual retry after connection returns.
- Keep critical phone numbers and already loaded safety instructions readable offline when feasible.

## Blocked

A blocked state occurs when the user cannot proceed because of missing permission, prerequisite, verification or safety condition.

It must explain:

- what blocks the action;
- who or what can resolve it;
- whether there is a deadline;
- the next available action;
- what work is already saved.

Examples:

- missing document: `Dodaj wszystkie strony decyzji, aby przygotować pismo.`
- permission: `Masz dostęp tylko do podglądu. Właściciel sprawy może zmienić Twoją rolę.`
- safety: `Najpierw sprawdź pilne zagrożenie. Do formularza możesz wrócić później.`

A disabled button alone is not a blocked state.

## Session expiry

- Warn before expiry when the session contains unsaved work.
- Let the user extend the session when security policy permits.
- After expiry, explain whether data was saved and provide a safe sign-in return path.
- Do not reveal sensitive page content on the signed-out screen.
- Preserve the intended return destination without putting sensitive values in the URL.

## Success

Success confirms a real outcome and the next consequence.

Use:

- a concise heading;
- what completed;
- what did not happen automatically;
- next action or safe return;
- receipt/history link when relevant.

Examples:

- `Dokument został zapisany. Nie udostępniliśmy go jeszcze prawnikowi.`
- `Zaproszenie wysłane. Dostęp zacznie działać po przyjęciu.`
- `Komentarz dodany. Prawnik otrzyma powiadomienie zgodnie ze swoimi ustawieniami.`

Do not use confetti, scores or gamified rewards.

## Urgent and critical state

Urgency is based on real risk, not engagement.

A critical state contains:

- explicit label such as `Pilne`;
- plain risk statement;
- exact deadline or immediate condition;
- one action to take now;
- emergency/professional escalation when applicable;
- source and confidence where relevant.

Do not animate, pulse or repeatedly shake urgent content. Persistent placement and clear wording are stronger.

## Archived, revoked and deleted

- Archived items remain understandable and recoverable when product rules allow.
- Revoked access shows who revoked it and when, without exposing content the viewer no longer has permission to see.
- Deleted items state whether deletion is pending, reversible or permanent.
- Do not keep a normal-looking active action on an archived/revoked object.

## Feedback placement

Use the narrowest appropriate scope:

- field error → beside the field;
- section error → inside the section with retry;
- page-level blocking error → top of the main content plus affected details;
- brief non-blocking confirmation → toast and persistent activity/history when consequential;
- deadline or permission change → persistent content, notification and history as needed.

Do not rely on a toast for information the user may need later.

## Toasts

Use toasts for brief, non-blocking confirmations such as:

- copied to clipboard;
- draft renamed;
- preference saved;
- reversible item moved.

Rules:

- do not steal focus;
- remain long enough to read;
- pause dismissal on hover/focus when relevant;
- include undo only when it can be honored reliably;
- do not place critical errors or deadlines only in a toast;
- copy states the outcome, not `Success`.

## Inline banners

Use a banner when information affects the whole current page or case:

- connection lost;
- access role changed;
- case archived;
- deadline uncertainty;
- document processing unavailable.

Keep banners persistent until the condition changes or the user safely acknowledges it. Avoid stacking more than two; combine related information by priority.

## Notifications

A notification is warranted when an event matters beyond the current screen.

### In-app

Use for comments, requests, document results, role changes and reminders.

### Email/push/SMS

Use according to explicit settings and urgency. Keep sensitive lock-screen/subject content minimal. A delivery channel failure must not silently mark the underlying task complete.

### Notification status

Track:

- created;
- delivered when known;
- read/opened;
- action completed;
- failed delivery when actionable.

Unread is not the same as unresolved.

## Optimistic UI

Use optimistic updates only for low-risk, reversible actions where rollback is clear, such as marking a non-consequential notification read.

Do not use optimistic completion for:

- sending a legal document;
- granting/revoking access;
- deleting a case/document;
- confirming a deadline;
- completing an upload;
- submitting information to an authority or external professional.

## Motion principles

Motion helps orientation and feedback; it does not decorate distress.

### Allowed

- subtle hover/focus transitions;
- selected card feedback;
- accordion open/close;
- progress movement after a real completed step;
- restrained panel entrance after navigation when it clarifies context;
- upload progress and state transition.

### Avoid

- auto-advancing carousels;
- parallax in task flows;
- looping gradients or glowing AI effects;
- pulsing warnings;
- bouncing primary buttons;
- celebratory confetti;
- long page transitions that delay action.

### Reduced motion

Under `prefers-reduced-motion: reduce`:

- remove non-essential transform and entrance animation;
- make scrolling immediate or minimally animated;
- keep progress and loading understandable through text/state, not movement;
- never require animation to reveal an action.

## Transition timing

- interaction feedback: `120–160ms`;
- disclosure/selection: `180–240ms`;
- large panel transition: maximum about `360ms`, only when useful.

Use consistent easing. Avoid spring/bounce behavior in legal, safety and document flows.

## State review matrix

For each changed feature, record or verify:

| Question | Check |
| --- | --- |
| What does the user see before data exists? | Initial/empty state. |
| What remains visible while loading? | Context and operation. |
| Can the action be submitted twice? | Loading lock/idempotency feedback. |
| What if one field/file fails? | Local error and preservation. |
| What if the network disappears? | Offline message and unsaved state. |
| What blocks progress? | Explanation and next path. |
| What does success actually mean? | Accurate confirmation and next consequence. |
| Is there a real deadline or safety risk? | Persistent explicit urgent state. |
| Can a status change elsewhere? | Refresh/conflict/activity behavior. |
| Does the message survive a missed toast? | Persistent location/history. |
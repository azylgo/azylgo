# UI rules

These rules turn the AzylGo brand into repeatable screen behavior. They apply to public pages, guest flows and authenticated workspaces.

## The screen contract

Before drawing or coding a screen, identify:

1. **Who is here?** User, lawyer, helper, team member or guest.
2. **What happened just before?** The screen must preserve orientation.
3. **What is the one main task?** A screen may support several facts, but normally has one dominant decision or action.
4. **What can go wrong?** Include deadline, safety, privacy, uncertainty and irreversible-action risks.
5. **What does the person need before acting?** Put that information before the primary action.
6. **What happens next?** The label and surrounding copy must make the outcome predictable.

A screen fails when it looks polished but the user cannot explain the next step.

## Information hierarchy

Use this order unless the task requires a documented exception:

1. Context or status: where the person is and what this screen concerns.
2. Plain-language title: the current question or task.
3. Short explanation: why it matters and what happens next.
4. Urgent or blocking information, when present.
5. Main content or fields.
6. Primary action.
7. Secondary help, sources and legal limitations.

Do not place a consequential warning after the button it should influence.

### One dominant action

- Use one visually dominant primary action per screen or card.
- Secondary actions are quieter text links or neutral buttons.
- Destructive actions are separated from the ordinary path and require clear consequence text.
- Do not give two equal blue buttons competing for attention.
- On mobile, the primary action may become full width. Keep it near the content it completes rather than permanently covering important text.

## Page anatomy

### Public page

A public page may be expressive, but should still follow:

- clear product promise;
- concrete problem and audience;
- how the product works;
- what the user can do inside it;
- trust, privacy and independence explanation;
- one primary conversion action;
- practical alternative for a person who is not ready to register.

Avoid abstract claims such as “revolutionary AI platform.” Show the real task: understand a letter, prepare documents, see a deadline, share a case with a lawyer.

### Transactional page

Use a restrained shell with:

- product identity and language control;
- visible location or back route;
- current task title;
- progress only when it helps estimate effort;
- a single main content column;
- contextual privacy/source information;
- action area after the decision or fields.

Do not surround every step with unrelated navigation.

### Dashboard or workspace

Prioritize action over reporting:

1. urgent deadlines and blocked tasks;
2. the next recommended action;
3. recent lawyer/team activity requiring attention;
4. case and document status;
5. lower-priority history and settings.

A user dashboard is not an analytics dashboard. Avoid charts unless a trend genuinely changes a decision.

## Navigation

- Use familiar labels: `Sprawy`, `Dokumenty`, `Terminy`, `Wiadomości`, `Profil` rather than conceptual product language.
- Keep the current section visible with text and shape, not color alone.
- Back actions must return to a predictable place and preserve safe unsaved work when feasible.
- Breadcrumbs are useful for deep case/document structures, not for short guided flows.
- Mobile navigation must expose the same essential destinations without hiding urgent items behind multiple taps.
- External official sources open with a clear external-link cue and should not interrupt an unfinished form without warning.

## Responsive behavior

Design and review at these conditions:

- `360px`: minimum supported mobile working width;
- approximately `560px`: compact-to-roomy mobile transition;
- approximately `900px`: single-column-to-desktop shell transition;
- desktop up to the documented max-width, without stretching reading lines.

Rules:

- Collapse multi-column forms and cards into semantic reading order.
- Do not hide essential status, deadline, source or action on mobile.
- Avoid horizontal scrolling except for a genuine data table with a supported mobile alternative.
- Sidebars become top context blocks or compact drawers; they must not consume the first screen with secondary information.
- Sticky actions must leave enough viewport for fields, keyboard and error messages.
- Test long words, translated labels, 200% zoom and mobile browser chrome.

## Forms

### Before asking

Explain why sensitive or unfamiliar information is needed. Ask only for data required for the current task.

### Field structure

Each field includes, as applicable:

- persistent visible label;
- required/optional status in words;
- short hint before entry;
- suitable input type and autocomplete value;
- validation after interaction or submit;
- error connected to the field programmatically;
- example only when it reduces ambiguity.

Placeholders are examples, never replacements for labels.

### Grouping

- Group fields by the user's mental model, not the database schema.
- Ask one difficult question at a time when the answer changes the path.
- Use a single page for a small, familiar set of fields.
- Split a long form into steps only when the divisions are meaningful and progress can be preserved.
- Do not make a step for one trivial field merely to create an artificial wizard.

### Choice controls

- Use radio buttons or selection cards for one choice from a short set.
- Use checkboxes for independent choices.
- Always allow `Nie wiem` when uncertainty is a legitimate answer and the system can handle it safely.
- Avoid ambiguous yes/no questions; repeat the important subject in the option or supporting text.
- A selected card needs a visible border/mark and state text where useful.

### Validation

- Validate format and completeness locally when possible.
- Do not accuse the user. State what is missing and how to fix it.
- Put a summary at the top after submit when several fields fail, then link to each field.
- Preserve valid answers after failure.
- Never clear an uploaded document or long narrative because another field failed.
- Distinguish “we could not save” from “your answer is invalid.”

## Progressive disclosure

Hide complexity, not consequences.

Good candidates for disclosure:

- legal background after a plain summary;
- source details;
- uncommon optional fields;
- advanced team settings;
- older activity.

Keep visible:

- current deadline and how it was calculated;
- what information is missing;
- who can see a document;
- what submitting or sharing will do;
- limitations of an automated result;
- the next action.

Use explicit labels such as `Dlaczego o to pytamy?`, `Pokaż źródła`, `Szczegóły terminu`, not `Więcej` without context.

## Status and risk hierarchy

Use semantic status levels consistently:

- **Neutral:** information or not started.
- **In progress:** work exists but is incomplete.
- **Needs attention:** a user decision or missing item blocks progress.
- **Important:** delay may create a problem; use amber plus words.
- **Urgent:** immediate safety issue or consequential deadline; use red plus explicit action and date/time.
- **Completed:** the task is finished or verified; use a check and clear completion text.

Do not label ordinary product engagement as urgent.

## Dates and deadlines

- Show consequential dates in absolute form, for example `12 sierpnia 2026`.
- Relative wording such as `za 3 dni` may accompany the absolute date, never replace it.
- State whether a deadline is confirmed, entered by the user or estimated.
- Explain the event that starts the deadline when known.
- A countdown is allowed only when the underlying date is reliable and the user can see the exact date.
- Do not use a red countdown for product scarcity or registration pressure.

## Dialogs and overlays

Use a dialog only when the current context must be preserved and the action is short.

Appropriate:

- confirm irreversible deletion or revocation;
- choose a sharing role;
- view a small source detail;
- resolve a blocking conflict.

Use a full page for:

- multi-step document preparation;
- complex legal explanation;
- long forms;
- document review;
- collaboration onboarding.

Dialogs require focus trapping, a clear heading, Escape behavior when safe, an obvious close action and no hidden critical information behind the backdrop.

## Tables and dense information

- Prefer lists and grouped rows for ordinary users.
- Use a table only when comparing values across columns is the task.
- Keep the key action and status in the first visible mobile view.
- Provide a stacked mobile representation when a table cannot fit.
- Avoid unlabeled icon-only table actions.
- Sort urgent and actionable items before completed history unless the user explicitly chooses another sort.

## Trust boundaries

- Visually separate AzylGo guidance from quoted official text or generated documents.
- Do not use Polish state emblems, official seals or layouts that imply an authority issued the interface.
- Official documents may use conventional print typography inside the document preview, but the surrounding AzylGo interface remains clearly branded.
- Show who created or changed a shared item and when.
- Make permissions visible before a user shares sensitive material.

## Language control

A language selector remains available on public and authenticated surfaces.

- Resolve a saved user choice first, then supported browser/OS language preferences, then the product fallback.
- Show language names in their own language and a short code where space is tight.
- A flag may appear as a secondary visual cue when the owner chooses it, but it must never be the only label because language and country are not equivalent.
- Changing language must not discard form data or move the user to an unrelated page.
- The control must work with keyboard, screen readers and long language names.

## Anti-patterns

Do not create:

- decorative dashboards with no next action;
- a card inside a card inside a card;
- unlabeled mystery icons;
- disabled buttons with no explanation;
- hidden deadlines below collapsible content;
- long centered body copy;
- low-contrast gray text for essential information;
- fake official styling;
- automatic carousels;
- hover-only instructions;
- celebratory gamification of legal progress;
- “AI magic” visuals that obscure what the product actually did.
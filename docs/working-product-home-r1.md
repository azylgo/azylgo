# Product Home R1 — implementation brief

Status: active implementation brief for the first Product State Atlas release.

## User and context

A person with a verified self-service account enters AzylGo on a phone, possibly under stress, before AzylGo has enough documents or facts to reconstruct the legal situation. They must reach a useful account home immediately instead of being held behind a long intake.

## Job and primary action

The account home must answer what AzylGo knows, what it does not know, and the single safest next action.

The primary action depends on state:

- new or partial profile: continue the smallest missing information step;
- profile ready for documents: add documents;
- document processing or review: see the waiting state;
- verified legal state: open the highest-ranked current task.

The first release implements the new/partial profile home and a safe return from intake.

## Product decision

Onboarding is no longer the account shell. It is a resumable task inside the account.

- A verified self account always opens a home screen.
- Missing profile facts and missing documents are represented as unknown, not as failure.
- The person may enter intake, save the current partial answer, and return to the home.
- A draft remains editable and does not become verified legal fact.
- Existing intake completion and document authority boundaries remain unchanged in R1.
- Document upload before complete intake is a separate backend release; the UI must not pretend it already works.

## Information hierarchy

1. Context: personal AzylGo account.
2. Human heading: what matters now.
3. Knowledge status: documents not yet read / profile incomplete.
4. One next-action card.
5. A short list of available account actions.
6. Privacy, help and account controls.

No decorative statistics, legal stage prediction or deadline estimate is shown without evidence.

## States

- loading: keep account context and say what is being checked;
- new draft: no answers yet;
- partial draft: progress exists and can be resumed;
- draft save failure: stay in intake, preserve local input and explain that the return did not complete;
- conflict: load the newest server state before returning;
- documents stage: hand off to the existing document flow;
- offline/system error: show a persistent retry and do not claim that data is saved;
- detention: preserve the existing short secure-session guard whenever detention facts are active.

## Accessibility and localization

- Mobile-first at 360 px with no horizontal scrolling.
- Native buttons and links, visible focus, at least 44 px targets.
- Heading receives focus when switching between home and intake.
- All copy comes from the localized content layer.
- All 13 supported locales have complete keys; RTL uses logical CSS properties.
- Meaning is present in text and never depends on color or icons.

## Privacy and safety

- No case facts, names, documents or answers in URLs, logs, analytics or notifications.
- The home may summarize only bounded state categories, never raw intake content.
- The screen explicitly says that AzylGo does not yet know the legal stage when documents are missing.
- Saving a draft does not submit, share, review or send anything.

## Validation

Focused checks:

- self account renders Product Home before intake;
- new and partial states expose one primary next action;
- returning from intake performs a protected draft save;
- failed save keeps the person in intake with recoverable feedback;
- documents-stage users still reach the existing documents flow;
- all locales have key parity and RTL metadata;
- 360 px, keyboard focus, long copy and reduced motion;
- existing intake authorization, CAS and detention tests continue to pass.

## Deliberate scope boundary

R1 does not loosen the backend requirement that intake be complete before document upload. That capability needs a separate authority/storage review and testable migration path. R1 does not invent deadlines, legal stages, representative activity or document status.

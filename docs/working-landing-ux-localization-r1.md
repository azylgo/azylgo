# Working brief: corrected landing, UX and localization R1

## Why this work exists

The V2 entry route reduced the public site to an account-creation funnel. That was a product misunderstanding. The public landing must again explain AzylGo as a complete product: who it helps, what becomes easier after registration, the in-Poland boundary, privacy and independence, and the value for lawyers, representatives, foundations and organizations.

This change must preserve the released registration, e-mail verification, intake and onboarding flows. The public landing is not allowed to collect case information, run a questionnaire, upload a document or begin protected product work.

## Product result

A person should understand within the first screen that:

- AzylGo is for people who are already in Poland and need international protection or help with a related immigration matter;
- AzylGo helps explain letters, organize documents, remember important dates and show one next action;
- the person may connect a chosen lawyer, representative or trusted helper and control access;
- account creation unlocks protected work, while sign-in remains available for an existing account;
- AzylGo is independent and does not organize entry into Poland, border crossing, transport or help at the border.

The complete public story contains:

1. a plain product promise;
2. a fictional product example showing one next action, an important date and scoped collaboration;
3. concrete benefits;
4. a short three-step explanation;
5. the in-Poland audience and border limitation;
6. privacy, independence and human-review boundaries;
7. a dedicated explanation for lawyers, representatives, foundations and organizations;
8. one final account-creation action and a secondary sign-in action.

Do not turn the landing into a registration form, questionnaire, document uploader or interactive case tool.

## Registration and onboarding invariants

This slice must not change:

- Better Auth request logic or authentication endpoints;
- registration, sign-in, password reset or e-mail verification state transitions;
- signed locale-cookie persistence and language-preserving handoff links;
- intake and onboarding APIs, branching, saved drafts or completion behavior;
- D1/R2 schemas, migrations, bindings or production configuration;
- role, authorization or profile-access rules.

Existing registration and onboarding regression tests remain mandatory. New landing tests add coverage; they do not replace the existing flow tests.

## Localization contract

All user-visible landing copy must come from a semantic locale pack keyed independently of Polish grammar. The active landing supports exactly the 13 locales in `AZYLGO_LOCALE_VALUES`.

- No `locale === "pl"` content branch.
- No import of the Polish-only legacy `homePl` pack from the active landing.
- No English fallback presented as a completed non-English locale.
- No sentence construction by concatenating translated fragments.
- Labels, headings, leads, notices, action text, aria labels and metadata use locale keys.
- Brand name, route paths, language codes, step numbers and deliberately hidden structural identifiers are not translation copy.
- RTL locales use the same information architecture with logical layout and correct document direction.
- Key parity is enforced by tests.

## UX rules for the first slice

- The first viewport explains the product, not the mechanics of e-mail verification.
- One dominant action: create a protected account. Sign-in is secondary.
- The product example is explanatory and non-interactive.
- Repeated marketing claims are removed; each section has a distinct job.
- Copy is short, direct and understandable under stress.
- Controls remain at least 44 px and long translations wrap.
- The language picker and saved-language behavior remain unchanged.
- Mobile review begins at 360 px; RTL and 200% text zoom are release checks.

## Wider interface audit

After the landing slice is stable, audit every active user-facing interface for:

- raw JSX text, literal placeholders, titles, aria labels and status messages;
- partial locale packs that silently fall back to English;
- duplicate questions or actions;
- avoidable wait states and unnecessary confirmation steps;
- screens without one obvious next action;
- misleading save/send/share states;
- inconsistent terminology between landing, authentication, intake and account workspace;
- long forms that can become one-question or one-decision steps without changing legal or authorization logic.

Each correction remains a bounded vertical slice with regression coverage. Auth, PII, permissions, migrations and production boundaries require separate reviewed work and are not delegated as ordinary UI tasks.

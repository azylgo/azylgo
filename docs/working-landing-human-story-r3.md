# Landing R3 — human product story

## Why the previous direction is rejected

The public home page must not be an explanation of registration, e-mail verification, passwords or forms. Those mechanics belong only to authentication and onboarding routes.

The first screen must answer, without legal jargon:

1. Who is AzylGo?
2. Who is it for?
3. What real problems does it solve?
4. What will the person understand or be able to do after using it?

The rejected iteration and its translations are not a base for the new copy.

## First-screen product promise

AzylGo is an independent digital helper for foreigners and people who need protection and are already in Poland.

The first screen should immediately cover situations such as:

- I received an official letter and do not understand it.
- I do not know which application or document I need.
- I do not know the deadline or what I must send.
- I am in detention or I am afraid of removal or transfer.
- I received a negative decision and do not know the next step.
- I am waiting for a decision, benefit or another action from an authority.

AzylGo explains the situation in plain language, keeps documents and dates together, and shows one clear next action.

Do not mention e-mail verification, password creation or registration steps in the hero.

## Tone

- human, calm and direct;
- simple enough for a stressed person with limited legal knowledge;
- concrete examples instead of product jargon;
- no exaggerated promises;
- no heavy legal catalogue on the first screen;
- no fake urgency or fear-based copy.

## Page structure

### 1. Hero — who we are and what problem we solve

The hero contains:

- one sentence identifying AzylGo;
- one strong, understandable title;
- one short explanation of the help;
- a compact list of real situations;
- one primary account action and secondary sign-in;
- no registration-form preview and no e-mail/password/check-address steps.

Suggested Polish direction:

> AzylGo to niezależny cyfrowy pomocnik dla cudzoziemców i osób potrzebujących ochrony, które są już w Polsce.
>
> Masz sprawę w Polsce i nie wiesz, co zrobić dalej?
>
> Pomożemy Ci zrozumieć pismo, znaleźć ważny termin, uporządkować dokumenty i zobaczyć następny krok — prostymi słowami.

Suggested real-problem panel:

- Dostałem pismo i go nie rozumiem.
- Nie wiem, jaki wniosek lub dokument złożyć.
- Nie wiem, ile mam czasu.
- Jestem w detencji lub boję się deportacji.
- Mam odmowę i nie wiem, co dalej.

### 2. What AzylGo actually does

Four simple outcomes:

1. explains an official letter in plain language;
2. shows what is missing and what must be checked;
3. keeps documents, dates and tasks in one case;
4. helps share the relevant part of the case with a chosen lawyer or helper.

### 3. Situations in which people use AzylGo

Use short human questions rather than legal module names:

- What does this letter mean?
- Which application should I prepare?
- Is there a deadline?
- What can I do in detention?
- What should I do after a refusal?
- What document is my lawyer asking for?

The section may mention international protection, residence matters, detention, removal, transfer, decisions, applications, benefits and official payments, but must not pretend AzylGo automatically resolves the legal matter.

### 4. How help looks after sign-in

A short three-step explanation:

1. add a letter, photo or basic case information;
2. receive a plain-language explanation and one next action;
3. keep documents, reminders and collaboration in one protected place.

Registration mechanics remain outside this explanation.

### 5. One case in one place

Show the practical value:

- documents;
- important dates;
- tasks;
- recent activity;
- people with access;
- what is ready, missing and next.

The example is explanatory, not interactive.

### 6. Independence and scope

Keep this short and calm:

- the person must already be in Poland;
- AzylGo does not organise entry or border crossing;
- AzylGo is independent from public authorities;
- it organises information and does not promise a result;
- detention, refusal and urgent deadlines should be reviewed by a human lawyer.

### 7. Final professional block

The last major content block is for lawyers, legal representatives, foundations and organisations.

It should describe a separate professional workspace, including the intended product model:

- a client connects a case by a code or accepts an invitation;
- the professional sees only the authorised case and scope;
- many client cases can be followed from one workspace;
- documents, deadlines, tasks and activity are visible together;
- automatic reminders and requests for missing documents reduce repetitive work;
- a team can see responsibility and case history;
- the client always sees who has access and can revoke it.

Do not bury this block in generic privacy copy. It is a distinct product proposition and should appear near the end of the landing.

Suggested Polish direction:

> Osobny panel dla prawników i fundacji
>
> Klient łączy sprawę kodem lub przyjmuje zaproszenie. Zespół widzi dokumenty, terminy, zadania i historię działań w jednym miejscu. Automatyczne przypomnienia i prośby o brakujące dokumenty pomagają prowadzić więcej spraw bez chaosu w mailach i komunikatorach.

If a capability is not yet released, describe it as being developed or planned rather than presenting it as currently available.

## Localization contract

- Every visible sentence, label, accessibility label and metadata value comes from semantic keys.
- No `locale === "pl"` content branch.
- No English object spread presented as a complete translation.
- No visible text assembled from translated sentence fragments.
- The full 13-locale set is required before merge to `main`.
- Polish and Russian are reviewed first as product-copy checkpoints before spending resources on the remaining translations.
- Machine-produced translations remain marked as unreviewed until checked by a competent language reviewer.

## Preserved technical boundaries

This landing change must not alter:

- Better Auth behavior or endpoints;
- registration, sign-in, e-mail verification or password reset state machines;
- intake and onboarding APIs, branching, saved drafts or completion behavior;
- D1/R2 schemas, migrations or bindings;
- authorization, role or client-access rules;
- production deployment or domain configuration.

## Acceptance test

Within ten seconds a new visitor should be able to say:

> AzylGo is for people already in Poland. It helps me understand my immigration or protection case, organise documents and deadlines, know what to do next, and work with a lawyer or helper. Lawyers and foundations will have a separate workspace with case connection, tracking and automation.

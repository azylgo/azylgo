# Landing R4 — approved visual-first production slice

## Approved product direction

The public home page speaks visually and begins with the person’s symptom, not with registration mechanics or legal categories.

The first screen communicates only:

- AzylGo is independent help for protection and migration matters in Poland;
- the person can start from what happened;
- AzylGo helps understand a letter, check risk and see one next step;
- one dominant action opens the existing account path.

The landing then shows six recognisable entry problems:

1. missing money;
2. a letter the person does not understand;
3. a negative decision;
4. detention;
5. no place to sleep;
6. uncertainty about what to do next.

The product mechanism is shown as one route:

`what happened → risk → next step → document / person / reminder`

The final professional block shows:

`client code → case in the panel → deadlines and documents → automatic reminders`

## Visual contract

- Brand palette and semantics: Azyl Ink, Route Blue, Safe Mint and Human Paper.
- System graphics and 2 px line icons rather than stock photography or trauma imagery.
- Line means process, node means decision and arrow means action.
- Short copy, large type, generous spacing and clear visual grouping.
- Mobile-first from 360 px with controls at least 44 px.
- RTL uses the same information architecture and logical CSS.
- No flags in language selection.
- No decorative red; urgency is not invented on the landing.
- No emoji in critical or product communication.

## Localization contract

All visible landing copy is stored in `app/content/landing-r4.ts` under one typed semantic structure. Every one of the 13 supported locales has an explicit pack with exact structural parity:

`pl, en, uk, ru, be, fr, ar, fa-AF, fa-IR, ps, ur, so, am`

There are no locale aliases, English spread fallbacks, Polish-only render branches or sentence fragments assembled in JSX.

Machine-produced copy is a release candidate and must not be represented as professionally reviewed by native speakers.

## Preserved product boundaries

This slice does not change:

- Better Auth requests, sessions or endpoints;
- registration, sign-in, verification, reset or account-deletion state transitions;
- onboarding, intake, detention session or document-upload APIs;
- D1/R2 schemas, migrations, bindings or production secrets;
- role, mandate, access or organisation authorisation rules;
- protected legal workflows;
- the current disabled public Navigator route.

The landing links to the existing localized registration and sign-in routes. It does not itself collect case data, upload files, calculate deadlines or claim that a professional has accepted a case.

## Release gates

- complete locale shape and no-fallback tests;
- rendered Polish landing test;
- registration and sign-in regression tests;
- complete repository build and test suite;
- lint;
- Cloudflare production gates and strict dry run;
- automatic rollback on failed branded-domain verification;
- post-deployment health and rendered-content verification on `azylgo.pl`.

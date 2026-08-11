# Design decisions

This log records durable product/design decisions and deliberate exceptions. Add an entry when a change affects several screens, changes a trust or safety boundary, or intentionally departs from the normal system.

Use the next sequential ID. Ordinary implementation details do not belong here.

## D-001 — Independent guide, not authority

**Date:** 2026-08-05  
**Status:** accepted

AzylGo must never visually or verbally imply that it is a Polish public authority, court, law firm or official decision-maker.

Consequences:

- no state emblems, seals or government-portal mimicry;
- generated documents remain clearly user-prepared or drafts unless genuinely issued elsewhere;
- guidance states source, scope and uncertainty;
- no promise of a legal outcome.

## D-002 — Clarity and safety outrank visual novelty

**Date:** 2026-08-05  
**Status:** accepted

The primary design KPI is that the user knows what to do now. Safety, deadlines, privacy, accessibility and factual accuracy outrank conversion and visual polish.

Consequences:

- one dominant task or action per screen;
- important information appears before action;
- no dark patterns, artificial scarcity, engagement urgency or decorative dashboards;
- expressive marketing treatment is allowed only when it does not reduce understanding.

## D-003 — Semantic brand palette

**Date:** 2026-08-05  
**Status:** accepted

The palette has stable meanings:

- route blue: action, link and current route;
- safe mint: protected, confirmed-safe or completed;
- warning amber: important caution;
- deadline red: immediate risk, critical error, urgent deadline or destructive consequence;
- human paper and workspace neutrals: canvas;
- ink: text and high-trust dark surfaces.

Consequences:

- red and mint are not decorative accents;
- status never relies on color alone;
- touched arbitrary shades should move toward semantic tokens rather than multiplying variants.

## D-004 — Mobile first at 360 px

**Date:** 2026-08-05  
**Status:** accepted

Every consequential user flow is designed and reviewed from a 360 px working width before desktop refinement.

Consequences:

- no essential deadline, source, status or action may disappear on mobile;
- multi-column forms collapse in logical reading order;
- touch targets are at least 44 px;
- long localized strings and browser text zoom must not clip controls.

## D-005 — Guest Navigator remains stateless

**Date:** 2026-08-05  
**Status:** superseded by D-011

The public guest Navigator performs safety-first orientation without collecting identity, accepting documents, calling an API or persisting answers in cookies or browser storage under the current architecture.

Consequences:

- the flow states that answers disappear after refresh or close;
- results may be deliberately copied, printed or shared by the user;
- registration is optional and does not silently import guest answers;
- saved cases, documents, deadlines and collaboration remain authenticated surfaces.

A future product change to persistence requires an explicit privacy, security and UX decision rather than a silent implementation change.

## D-006 — Collaboration uses explicit scoped permissions

**Date:** 2026-08-05  
**Status:** accepted

A case owner may connect a lawyer, organization worker or trusted helper, exchange selected documents and follow activity in one place. Access is understandable, scoped and revocable.

Consequences:

- recipient, case/document scope and permission level appear before invitation or sharing;
- broad access is never preselected merely to reduce clicks;
- pending, accepted, expired and revoked states are visible;
- consequential access changes preserve actor and timestamp;
- collaboration requests look like tasks, not official orders.

## D-007 — Language choice is explicit; flags are secondary

**Date:** 2026-08-05  
**Status:** accepted

AzylGo may use a small flag as a secondary visual cue in the language selector because the product owner requested it, but the control must always include a readable language name or code.

Consequences:

- a flag is never the only selector label;
- language is not treated as nationality or country selection;
- the selector remains keyboard and screen-reader accessible;
- explicit user choice overrides browser or operating-system detection;
- changing language preserves the current route and safe in-progress work.

## D-008 — Product UI before generic AI imagery

**Date:** 2026-08-05  
**Status:** accepted

AzylGo explains value through real supported tasks and product UI rather than robots, glowing gradients, “AI magic” or fabricated analysis visuals.

Consequences:

- public pages show concrete outcomes such as understanding a letter, preparing documents, seeing a deadline or sharing with a lawyer;
- screenshots and demos use fictional data;
- generated visual assets are limited to non-identifying illustration or concept support;
- no fabricated documents, seals, signatures, officials or testimonials.

## D-009 — Consequential information carries source and confidence

**Date:** 2026-08-05  
**Status:** accepted

Legal or procedural guidance, dates and case stages must distinguish verified facts, user-provided facts, estimates and missing information.

Consequences:

- consequential guidance shows source and freshness date;
- deadlines use an absolute date and state whether they are confirmed, user-entered or estimated;
- an estimate cannot silently become a verified status;
- uncertainty leads to a safe verification action rather than false confidence.

## D-010 — One product, two density levels

**Date:** 2026-08-05  
**Status:** accepted

The public site may be spacious and expressive; transactional and authenticated surfaces are calmer and denser. Both use the same tokens, terminology, trust model and interaction logic.

Consequences:

- public pages may use larger display type and stronger section composition;
- forms, case work and collaboration prioritize task hierarchy over marketing expression;
- neither surface may imitate a government portal or generic enterprise dashboard;
- a concept uses the same status, deadline and permission vocabulary across public explanation, product UI and notifications.

## D-011 — Public landing is informational and product work requires an account

**Date:** 2026-08-05  
**Status:** accepted

The public landing explains AzylGo, its audience, limits and account value. It does not run Navigator, collect case answers, record voice, upload documents or begin case work. Navigator and all case functionality require registration or sign-in.

Consequences:

- the primary public action is account creation and sign-in is the secondary action;
- essential emergency and practical public information may remain reachable without an account, but case triage and stored work do not start on the landing;
- the landing states that AzylGo is for people already in Poland and does not organize entry, transport, border crossing or help at the border;
- lawyers, representatives, foundations and organizations receive a dedicated product explanation and registration route;
- a professional role claim does not verify credentials or grant access to a client's data without separate authorization.


## D-012 — Account access is not gated by complete onboarding

**Date:** 2026-08-11  
**Status:** accepted

A verified self-service account opens on the account home even when profile facts or documents are incomplete. Onboarding is a resumable task inside the account, not the account shell.

Consequences:

- missing profile facts and documents are shown as unknown, not as failure;
- the account home states what AzylGo cannot yet determine and does not guess the legal stage;
- only information required for the current safe action may block that action;
- non-critical questions offer a later-return path and preserve confirmed server-side progress;
- document upload, legal analysis and other capabilities may retain explicit backend prerequisites until separately reviewed, but the interface must explain those boundaries without blocking entry to the account;
- a draft answer is not treated as a verified fact, review or submission.

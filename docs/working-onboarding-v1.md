# Mandatory onboarding v1 — implementation brief

Status: release implementation note for the canonical v1 flow. It supersedes
older notes that treated the self-account home as the first post-verification
screen or put housing before the protection-procedure question.

## User and job

A person who has just verified a self account must describe the minimum facts
needed to route their case safely before entering the personal cabinet. The
first two answers establish two independent axes: physical situation and legal
procedure. The flow then collects only the existing R1 minimum profile needed
for document work.

## Entry, gate, and exit

- `/onboarding` is the stable manual URL. Query strings never carry personal
  data.
- Guests are redirected server-side to sign-in with `/onboarding` as a safe
  return target. Unverified sessions are redirected to e-mail confirmation.
- A verified self account with a draft sees onboarding; direct `/konto` access
  is redirected server-side to `/onboarding` before cabinet data is loaded.
- A completed onboarding (`status = documents`) is redirected from
  `/onboarding` to `/konto`. Helper accounts also use their existing `/konto`
  route.
- Submission is idempotent. A lost response or repeated completion resolves to
  the same completed account state.

## Sequence and independent axes

1. Physical situation: `liberty` or `detention`.
2. International-protection procedure: `yes`, `no`, or `unknown`.
3. Housing, at liberty only: open centre, elsewhere, or no stable place.
4. Return decision: yes, no, or unknown.
5. Existing R1 minimum identity, citizenship, optional phone, and summary.

Detention never implies that a person is in or outside the international-
protection procedure. All six combinations of the first two answers are valid.
The legacy wire property `protectionAccepted` remains for v1 compatibility.
The old D1 column `protection_accepted` keeps its yes/no constraint while the
additive `procedure_status` column stores the independent yes/no/unknown answer.
A later contract version may rename the wire property after consumers migrate.

## Persistence, privacy, and recovery

- The existing encrypted, account-scoped Intake R1 draft remains the single
  self-profile source for onboarding. Its unique `account_id`, optimistic CAS,
  immutable revisions, and encrypted PII history remain intact.
- Identity is not copied into the legacy plaintext `person_profiles` model.
- Old yes/no values are backfilled into `procedure_status` and remain readable.
  For yes/no, writes keep both columns aligned; for unknown, the legacy column
  is null. The production migration is additive and never drops or renames a
  referenced table.
- A draft saved under the old liberty order at `housing` is resumed at
  `protection` when that mandatory answer is missing. Completed drafts remain
  completed.
- `/onboarding`, `/konto`, and portal APIs are private and receive
  `Cache-Control: private, no-store, max-age=0`.

## Interaction and responsive requirements

- One question and one dominant action per screen; saves are authoritative and
  recover from version conflicts without leaking the draft in error payloads.
- After a step change, keyboard focus moves to the new heading. Validation
  moves focus to the first invalid control; choice cards use native radios and
  all actions remain keyboard reachable.
- At 360 px, the header wraps without horizontal scrolling, controls retain a
  44 px minimum target, and long labels wrap rather than clip.
- All 13 supported locale packs have key parity, including the new procedure
  `unknown` label. RTL locales inherit logical-direction layout; progress and
  focus semantics remain language independent.

## Release checks

- Verify both route guards, all six first-axis combinations, legacy-draft
  resume, repeated submit, locale parity, 360 px layout, keyboard-only use, and
  private no-store headers.
- Verification links must resolve to `/onboarding`; `/konto` remains the final
  safety net if an older link still targets the cabinet.
- No auth delivery, OAuth, document workflow, release flag, or Cloudflare
  configuration change is part of this slice.

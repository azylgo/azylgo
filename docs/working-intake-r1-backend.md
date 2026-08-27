# Intake R1 backend working note

## Scope

This additive backend implements the approved self-service onboarding before
document upload. It stays isolated from v118 and document processing so the
client integrates against a stable contract.

There is no guest path. A signed-in user must have a verified email and a
self account.

## Contract

`lib/intake-r1.ts` exports `IntakeR1State`, `IntakeR1Input`, and
`IntakeR1Step`.

Steps:

`location -> protection -> housing (liberty only) -> return_decision ->
identity_method -> identity -> citizenship -> phone -> summary -> documents`

Rules:

- housing exists only at liberty and has exactly three values;
- current international-protection procedure is yes/no/unknown and independent
  of liberty/detention; the legacy `protectionAccepted` name stays wire-
  compatible for v1, while additive `procedure_status` storage falls back to
  the old yes/no `protection_accepted` column;
- a return decision is yes/no/unknown;
- detention uses manual names and birth date, with no housing or TZTC fields;
- liberty supports manual, photo and no-TZTC identity paths;
- legal names and birth date are required in every identity path;
- citizenship codes repeat and deduplicate, or stateless clears the list;
- phone is optional and a non-empty value must be E.164;
- photo records the intent only; OCR is a later document integration.

## HTTP API

All responses use `Cache-Control: private, no-store`.

- `GET /api/portal/intake` returns or initializes current state.
- `PUT /api/portal/intake` accepts
  `{ expectedVersion, currentStep, input }` and performs a full CAS save.
- `POST /api/portal/intake` accepts
  `{ action: "summary" | "submit", expectedVersion }`.

A stale request returns HTTP 409 with `VERSION_CONFLICT` and current state.
Submit validates the draft and advances onboarding to `documents`.
It does not submit a document package. A repeated submit after a lost response
returns the existing documents state.

Errors are JSON:

```json
{
  "error": { "code": "VERSION_CONFLICT", "message": "..." },
  "state": {}
}
```

The UI localizes by stable code and never renders the backend message.

## D1 persistence

The isolated tables are:

- `intake_r1_drafts`;
- `intake_r1_citizenships`;
- `intake_r1_revisions`;
- `intake_r1_schema_migrations`.

Schema statements use `IF NOT EXISTS`; migration registration uses
`INSERT OR IGNORE`. Draft writes compare account, version and draft status.
A random `last_mutation_id` scopes citizenship replacement and the immutable
revision inside one D1 batch.

`assertIntakeReady(user)` is the only document boundary. It derives
`{ accountId, intakeId }` server-side from a verified self session and requires
`intake_r1_drafts.status = documents`. No client supplies either authority ID.

## v118 compatibility

Compatibility is one-way and read-only. The first R1 read may conservatively
seed unambiguous facts from an existing v118 draft. R1 never writes a v118
table and never marks old onboarding as R1 complete.

## Security and privacy

- route and storage reject unverified email;
- identity comes only from the authenticated session;
- mutations require same-origin JSON;
- request bodies are streamed with a 64 KB limit;
- sensitive input is absent from URLs and logs;
- normalization clears contradictory hidden housing and TZTC data.

## Deliberate omissions

- no reviewer or lawyer workflow;
- no legal map;
- no post-review cabinet;
- no deployment;
- no automatic document package submission.

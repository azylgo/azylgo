# Intake R1 — implementation brief

Status: working implementation brief for the first release. The approved product specification is `../AZYLGO_INTAKE_R1_IMPLEMENTATION_SPEC_FINAL_RU.md` in the project mirror.

## User and job

An asylum seeker creates a verified account, answers only facts they can reliably know, uploads every document available to them, submits an immutable package, and then sees a calm waiting screen while AzylGo processes it. The flow must remain usable on a shared low-end phone at 360 px and with long RTL translations.

## Entry and exit

- Entry: verified applicant session at the stable `/onboarding` route; no guest
  path. An incomplete self account that requests `/konto` is redirected here.
- Draft exit: answers are saved after each completed step and the user can safely return.
- Submission exit: the account shows only the processing state and “add more documents”. Legal map, address tools, cases, OCR controls, reviewer and lawyer surfaces are not part of this release.
- Detention exit: after 30 seconds without confirmed user activity the server session is revoked, local state is cleared, and the browser returns home with the language chooser forced open.

## Screen sequence

1. Current situation: detention or at liberty.
2. Current international-protection procedure: yes, no, or unknown. This is
   independent of liberty or detention.
3. Housing (at liberty only): open centre, housed elsewhere, street/no stable place.
4. Return decision: yes, no, or unknown.
5. Identity method: detention is manual only; at liberty offers TZTC photo, manual entry, or no TZTC.
6. Personal data: given names, family name, birth date; TZTC number/issue/expiry only when applicable. Photo extraction is always confirmed by the person.
7. Citizenship: searchable country list, repeatable values, stateless as the first option; no free text and no “unknown”.
8. Phone: optional E.164 input, `+48` suggested but editable, explicit “I do not have a phone”.
9. Summary and explicit confirmation.
10. Documents: add files immediately, visible progress/retry/remove, submit package, or save and return.
11. Waiting: submitted timestamp, “usually within 24 hours”, processing animation that does not imply completion, and add supplemental documents.

## Required states

- Loading/saving/saved/offline retry for draft steps.
- Inline validation with focus moved to the first error.
- Unsupported locale picker before registration.
- Upload queued/uploading/succeeded/failed, including a non-JSON 413 response.
- Empty document draft, partially uploaded draft, package submitting, submitted/waiting, delayed, and supplemental draft.
- Detention warning at 20 seconds and expiry at 30 seconds.
- Reduced-motion mode and full keyboard operation.

## Content and trust

- One question and one dominant action per screen.
- Offer “unknown” only for the international-protection procedure and return
  decision. Never infer one axis from the other.
- Never expose “run OCR”; processing starts under the hood after upload/submit.
- Explain accepted formats, 128 MB per file, privacy boundary, and that a human may correct recognition.
- Do not claim that a lawyer has seen the file. Reviewer and post-review product are outside this release.

## Acceptance checks

- The branch logic above is enforced both client- and server-side.
- An unverified account cannot enter onboarding APIs.
- All supported locales render without clipped actions; Arabic/Dari/Persian/Pashto/Urdu use RTL.
- No old legal workspace is reachable before a later release explicitly unlocks it.
- Direct upload failures never call `response.json()` unconditionally.
- 360 px, keyboard focus, screen-reader labels, reduced motion and detention expiry are covered by tests or manual evidence.

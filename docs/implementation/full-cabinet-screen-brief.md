# Full cabinet implementation brief

## User and context

AzylGo serves a case owner using a phone, an invited helper or qualified professional, and internal reviewer/operations/privacy/security staff. A user may be stressed, work in a non-native language, use a shared device, have a weak connection, and upload a disordered set of sensitive photographs and PDFs.

## Job and primary actions

- Applicant: understand what matters now, add and organize evidence, resolve machine suggestions, complete a task, review a cited draft, and deliberately export or share it.
- Professional: work only on assigned dossiers within an explicit grant and qualification, request missing evidence, and make a version-bound review decision.
- Staff: claim a queue item, reveal only the content required for a recorded purpose, complete the appropriate R1/R2/R3 review, and operate the platform through capability, JIT and four-eyes controls.

Each route has one dominant action. Upload, generation, storage, review, export, sharing and submission are always separate states and actions.

## Risk and certainty

- Immediate detention, removal risk and confirmed consequential deadlines outrank all ordinary work.
- A date or fact is `machine_suggested`, `user_provided`, `document_grounded`, `professionally_confirmed`, `conflicted` or `unknown`; the UI never silently upgrades certainty.
- Every consequential fact, deadline and draft assertion points to an immutable source asset, page and version anchor.
- Document bytes, OCR text, embeddings and dossier prompts never enter URLs, logs, notification previews, analytics or external AI services.
- Applicant authority derives from the authenticated account. Professional and staff access is re-evaluated for every resource/action; a locator ID never grants authority.

## Information visible before action

- exact object and version;
- certainty, source and freshness;
- recipient and access scope for collaboration;
- what the action will and will not do;
- missing/conflicting evidence;
- whether work is saved and how to recover from failure.

## Product patterns

Use the existing AzylGo semantic palette, typography, focus and motion rules. Reuse next-action, deadline, source, notice, document, activity and permission patterns. Applicant screens remain task-led rather than analytical dashboards. Staff screens may be denser but retain the same status and trust vocabulary.

## Required states

Every data route implements initial, loading, ready, empty, incomplete, validation error, recoverable system error, offline, blocked/permission denied and success behavior. Upload and processing additionally expose selected, uploading, stored, scanning, extracting, needs-correction, failed and ready states per file. Consequential mutations use server-confirmed results, idempotency and version preconditions; they are never optimistic.

## Mobile, localization and accessibility

- 360 px is the minimum working width; essential source, deadline, status and action are never hidden.
- Controls are keyboard-operable with visible focus and at least 44 px targets.
- Reorder and crop have non-drag alternatives.
- Long translations grow vertically; logical properties and RTL are supported while document pages and coordinates remain unmirrored.
- Global applicant catalogs ship in all 13 declared locales with English as runtime fallback, never as a missing-translation substitute.
- Sensitive preview requires deliberate reveal on shared devices.

## Success contract

A synthetic 60-photo dossier can be uploaded with interruption recovery, scanned, split/grouped/reordered, OCRed, translated where required, reviewed into grounded facts/proceedings/deadlines, turned into a cited draft and deterministic PDF/ZIP export, shared through a scoped grant, audited on every sensitive read, and deleted subject to legal hold. No step implies authority submission and no real dossier content leaves the private processing boundary.

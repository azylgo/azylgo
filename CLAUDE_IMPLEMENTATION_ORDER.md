# Claude implementation order: rebuild AzylGo as one coherent product

## Authority and objective

The product owner explicitly delegates implementation to Claude. Work in this
isolated branch and write the product code yourself. Do not stop after an audit,
architecture document, backlog, mockup, or recommendation. Inspect, decide,
implement, and leave coherent local commits for independent Codex acceptance.

The requested outcome is the complete AzylGo cabinet, not the currently reduced
intake-only v1 and not an intentionally cut-down MVP. Dependency waves are
allowed, but do not silently delete requested areas or label them optional.

## Repository boundaries

- This worktree starts at current `origin/main` commit
  `9ef6d1e894f5a8a6250317017ea2c8f724d1cdb8`.
- Read `AGENTS.md`, `docs/codex-release-workflow.md`, `AI_DESIGN.md`, and the
  relevant files under `docs/design/` before interface changes.
- A prior dirty implementation exists at
  `../azylgo-full-cabinet`. Treat it as read-only salvage material. It contains
  hundreds of uncommitted files for applicant, staff/admin, dossier, APIs,
  migrations, workers, document processing, and private AI. Inspect and reuse
  sound pieces selectively; do not edit that source worktree and do not copy it
  wholesale over current `main`.
- The durable product contract is summarized below. Historical V118/V122/V127
  code is domain material, not evidence that a route works.
- Never open `.env*`, `.dev.vars*`, credentials, production databases, user
  documents, deployment caches, or real PII. Do not use production access.
- Do not push, merge, deploy, run remote migrations, or change `main`. Local
  ordinary commits in this isolated branch are required.

## Confirmed current failures that must be corrected

1. `/admin` is intentionally absent and a test currently requires its absence.
   Replace that obsolete contract with a real, capability-scoped internal
   operations/admin product. Do not restore an omnipotent legacy bypass.
2. `system_admin` is included in helper-mode resolution. An
   `applicant + system_admin` account can lose the self cabinet without gaining
   an admin UI. Replace the overloaded role shortcut with explicit capabilities
   and separate account/persona selection where needed.
3. Active `IntakeR1` normalizes controlled form state on every `onChange` and
   trims spaces. Composite names such as `Muhammad Fayaz` become
   `MuhammadFayaz`; phone editing is also damaged. Preserve raw editing state
   and normalize only at a safe save boundary.
4. Changing account locale calls `window.location.reload()` and can discard
   unsaved input. Preserve form state and switch locale without destructive
   reload.
5. Date maxima use UTC ISO dates and can reject the local Warsaw date after
   midnight. Use a timezone-correct local calendar date.
6. Intake version conflicts overwrite unsaved local input. Provide explicit
   conflict recovery/merge and never silently discard entered data.
7. V118 onboarding, V122 legal map, and V127 legal workspace contain opposing
   self/legacy gates; some components are not mounted by any route. Retire or
   adapt them into one reachable architecture rather than preserving dormant
   generations.
8. The active self cabinet exposes only a home shell, intake/documents, and a
   limited Life-to-Law result. Cases, facts, timeline, deadlines, tasks,
   collaboration, activity, exports, and AI are disconnected or legacy-only.
9. UI copy promises 24-hour processing without an operating review capacity.
   Remove false SLA claims. UI advertises 128 MB while the production proxy is
   approximately 10 MB; make upload architecture and copy truthful.
10. Existing tests often inspect source strings or use fully mocked services.
    Do not treat them as proof of a browser-reachable user journey. Replace
    obsolete absence tests and add behavioral coverage for reachable flows.

## Required unified product

Use one account-authorized Dossier per person with parallel Proceedings. Active
Intake R1 ownership remains the server authority. Adapt useful legacy data
through migrations/compatibility adapters; do not perform a destructive rewrite.

Implement one navigable, mobile-first applicant cabinet containing:

- Today/home with honest current state and one safe next action;
- profile, situation, dependants, and parallel proceedings;
- resilient onboarding with autosave/resume, yes/no/unknown, optional voice
  capture where privacy-safe, and no input loss;
- document inbox and studio supporting large batches/60+ photos, interrupted
  uploads, preview, rotate, order, crop, split/merge, duplicate suggestions,
  immutable originals, versioned normalized documents and PDFs;
- OCR, language detection, translation, classification, structured candidates,
  source anchors, confidence, confirmation/correction, and conflicts;
- facts, chronology, events, delivery evidence, missing evidence, and deadline
  candidates that require authorized human confirmation;
- tasks, requests, messages/comments, notifications, and activity history;
- scoped collaboration grants with immediate revoke;
- drafts, evidence index, versioned dossier PDF/export ZIP, provenance, and
  explicit draft/not-submitted boundaries;
- privacy controls, export, deletion request, session/access visibility;
- a visible personal AI assistant grounded only in authorized dossier material,
  clearly separating candidate/draft output from confirmed legal facts and
  never submitting or making consequential decisions.

Implement one professional workspace for helper/NGO/lawyer/reviewer work:

- assigned dossiers and proceedings only;
- workload, tasks, requests, document/fact/deadline review;
- claim/lease, R1/R2/R3 qualification boundaries, corrections, reasons,
  conflicts, second review, activity, and source-linked drafting;
- purpose-bound, time-limited access with audit and no global PII browsing.

Implement an internal operations/admin product on a protected internal surface:

- operations overview and honest capacity/SLA state;
- processing failures, quarantine, retries, stuck/manual jobs;
- reviewer queues and assignments;
- people, organizations, qualifications, suspension, sessions, and scoped role
  grants;
- account support without default impersonation;
- privacy requests, export/deletion/legal holds and retention;
- translation and legal-content governance;
- model/prompt/schema release and evaluation governance;
- security incidents, platform health, immutable audit, and content-access log;
- step-up and two-person approval for dangerous grants, permanent deletion,
  bulk export, dossier merge, R3 override, and comparable actions.

## Safety and interaction requirements

- Original uploads are immutable; every derivative has hashes and provenance.
- Upload, process, group, confirm, review, share, generate, export, and official
  submission are distinct states.
- AI proposes candidates and drafts only. It cannot confirm consequential facts
  or deadlines, grant access, delete originals, send, or submit.
- Do not send real user documents to external models. Use synthetic fixtures.
- Fail closed for cross-account, missing-grant, missing-assignment, and missing
  capability access.
- Do not expose sensitive text in URLs, logs, analytics, notifications, or demo
  fixtures.
- Support 360 px, keyboard, visible focus, 200% zoom, long translations, RTL,
  weak connections, interruption, loading, empty, partial, conflict, blocked,
  error, success, and urgent states.
- User-facing copy must use semantic locale catalogs with complete schema and
  English runtime fallback. No literal strings hidden in rendered JSX.
- AzylGo informs, organizes, and drafts; it does not promise a legal outcome or
  pretend that an unavailable human review service exists.

## Execution contract

1. Take one repository snapshot and do not restart the same audit repeatedly.
2. Decide the canonical architecture, then implement real vertical behavior.
3. Prefer adapting sound current or salvage code over creating a fifth product
   generation.
4. Keep each local commit coherent and an ordinary descendant of `origin/main`.
5. Use focused checks while coding. Do not spend the session repeatedly running
   the entire existing suite.
6. Continue through dependency waves as far as the session permits. Do not stop
   merely because a plan or backlog has been written.
7. Before stopping, leave `CLAUDE_HANDOFF.md` with completed commits, real
   reachable flows, migrations, focused checks run, known failures, and the
   exact next implementation step. Do not claim completion based only on file
   presence or mocked/source-regex tests.

Codex will independently inspect and test the resulting branch. Claude must own
the implementation; Codex will not fill unfinished application code during this
delegation.

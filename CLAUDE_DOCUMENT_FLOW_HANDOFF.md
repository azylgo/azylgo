# Claude document-flow implementation handoff

Updated: 2026-09-05 (Europe/Warsaw)

Status: **partial WIP; do not merge, push or deploy**

## Requested outcome

Implement the approved end-to-end flow in `docs/implementation/production-cabinet-document-flow-correction-2026-09-05.md`: applicant uploads unsorted materials, private processing proposes a complete package, staff compares originals with the proposal and approves or requests missing material, and the applicant receives a localized status/request. Human staff chat remains separate from the assistant and preserves original plus translated messages.

## Checkout and base

- Worktree: `C:/Users/viach/Documents/ChatGPT/AzylGo Offline/azylgo-claude-document-flow`
- Branch: `codex/claude-document-flow`
- Production/source base: `7013a48f751e50d404ef1073c8a9cf5f6625f3d9`
- Approved-plan commit: `f65adcaca386fd491a9b7d5b2a86d2695788ed41`
- No production, Cloudflare, GitHub, secret, PII or real-document access occurred.

## External implementation attempt

- Claude Code: `2.1.261`
- Model request: `opus`, high effort
- User-reported Anthropic balance before the call: USD 22
- Host budget cap for the one call: USD 20; actual charged amount is not established and must not be inferred
- Tool boundary: restricted to repository `Read`, `Edit`, `Write`, `Glob`, and `Grep`; no shell, network, Git or sibling-worktree access
- Session ID: `04b83cd3-545a-4abd-8757-e152b07384f5`
- Terminal failure: `API Error: 400 You have reached your specified API usage limits. You will regain access on 2026-10-01 at 00:00 UTC.`

This is an external provider/account limit, not a product-code failure and not evidence that the USD balance is zero. Do not retry the same Claude call before the provider limit changes.

## Files produced or changed before the limit

New:

- `CLAUDE_DOCUMENT_FLOW_TASK.md` — bounded implementation instruction supplied by Codex.
- `drizzle/0040_dossier_document_packages_and_translation.sql` — package, package-document/page/warning/run, translation and information-request schema proposal.
- `db/dossier/document-package.ts` — package job planning, private-AI input/result handling, proposal persistence and manual fallback proposal.
- `db/dossier/document-package-review.ts` — staff package read/correct/approve/request/reprocess command proposal.
- `db/dossier/message-translation.ts` — encrypted source-preserving translation queue proposal.

Modified:

- `drizzle/meta/_journal.json` — registers migration `0040`.
- `db/dossier/intake-processing-bridge.ts` — attempts to enqueue package processing after isolation.
- `worker/dossier-processing-entry.ts` — attempts to process package and message-translation jobs and recover them from scheduled work.
- `db/dossier/staff-commands.ts` — attempts to dispatch package review actions through the existing review command path.

## What is not implemented

The Claude call ended before these required parts were written:

- applicant receipt/status route and removal of the applicant Document Studio redirect;
- applicant API for package status and requests;
- staff API response shape and complete package-review route wiring;
- staff original-versus-proposed review screen;
- creation/download of the original bundle, clean per-document PDFs, proposed master package, inventory and page map;
- support-conversation integration that queues translations for every message and returns recipient-language plus original text;
- chat redesign, delivery state, attachments and request cards in the message timeline;
- response-upload linkage and `answered_pending_review` behavior;
- simplified applicant navigation and conditional home behavior;
- removal of the obsolete detention card;
- natural spaces in multi-part name fields;
- compact upload UI and aggregate progress;
- localization catalog changes for every required locale;
- focused tests and a Claude-authored final handoff.

## Known unverified/invalid state

- No TypeScript check, migration check, unit test, build or browser check was run.
- `db/dossier/document-package.ts` contains **6 NUL bytes**, the first at byte offset `11056`. Git treats it as binary. This must be repaired before any compiler result is meaningful.
- The new migration and large server modules have not received an integration, privacy, authorization or rollback review.
- The package worker currently submits operation `policy-classify`; compatibility with the existing private-AI operation contract is unverified.
- It is unverified that package job creation waits for every file in a multi-file upload rather than the completion of one isolation job.
- It is unverified that the proposed review action dispatch satisfies the existing claim/lease/qualification rules.
- The new translation queue is not yet connected to ordinary support-message creation/read paths.
- New untracked files are not included in ordinary `git diff --stat`; inspect them explicitly.

## Exact next action

Do not merge this WIP.

When development resumes, continue in this exact worktree and branch. Either resume Claude session `04b83cd3-545a-4abd-8757-e152b07384f5` only after Anthropic reports the limit changed, or let the authorized lead continue locally after the owner's Codex limit returns. Do not start another broad repository audit.

The first implementation steps are:

1. remove the NUL-byte corruption without changing intended string semantics;
2. run one focused TypeScript/import check to classify the partial backend;
3. verify migration `0040` against migrations `0027`–`0039` and existing D1 constraints;
4. finish one coherent vertical path before adding secondary polish: upload receipt → package processing → staff review → localized request/response;
5. implement the remaining cabinet/chat/onboarding corrections from the approved plan;
6. run the single synthetic end-to-end acceptance flow specified in the plan;
7. only then inspect the full diff, commit a candidate, integrate by ordinary ancestry from `origin/main`, and release through the existing Codex-owned process.

## Closure condition

This branch becomes mergeable only when every required route is connected, the synthetic applicant/staff flow passes, all originals remain accounted for, translations preserve originals, required locales are complete, the staff—not the applicant—owns manual assembly, and Codex has reviewed and accepted the final diff. A schema or backend module alone is not completion.

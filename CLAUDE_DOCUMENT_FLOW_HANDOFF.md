# Claude document-flow implementation handoff

Updated: 2026-09-05 (Europe/Warsaw)

Status: **partial WIP after two bounded Claude passes; do not merge, push or deploy**

## Requested outcome

Implement the approved end-to-end flow in `docs/implementation/production-cabinet-document-flow-correction-2026-09-05.md`: applicant uploads unsorted materials, private processing proposes a complete package, staff compares originals with the proposal and approves or requests missing material, and the applicant receives a localized status/request. Human staff chat remains separate from the assistant and preserves original plus translated messages.

## Checkout and base

- Worktree: `C:/Users/viach/Documents/ChatGPT/AzylGo Offline/azylgo-claude-document-flow`
- Branch: `codex/claude-document-flow`
- Production/source base: `7013a48f751e50d404ef1073c8a9cf5f6625f3d9`
- Approved-plan commit: `f65adcaca386fd491a9b7d5b2a86d2695788ed41`
- No production, Cloudflare, GitHub, secret, PII or real-document access occurred.

## External implementation attempts

- Claude Code: `2.1.261`
- Model request: `opus`, high effort
- User-reported Anthropic balance before the first call: USD 22
- First host budget cap: USD 20; the provider stopped the call at the account usage limit and did not return a cost receipt
- Tool boundary: restricted to repository `Read`, `Edit`, `Write`, `Glob`, and `Grep`; no shell, network, Git or sibling-worktree access
- Session ID: `04b83cd3-545a-4abd-8757-e152b07384f5`
- Terminal failure: `API Error: 400 You have reached your specified API usage limits. You will regain access on 2026-10-01 at 00:00 UTC.`

This was an external provider/account limit, not a product-code failure and not evidence that the USD balance was zero.

On the same date the owner explicitly reported that the provider limit had changed and that USD 11 remained, authorizing continuation. Codex resumed the same session once with a hard USD 10 host cap and the same restricted repository-only tools. The provider receipt for this second pass was:

- terminal reason: `budget_exhausted` / `Reached maximum budget ($10)`;
- reported cost: **USD 10.14132**;
- no web search, network tool, shell, Git, production, secret or real-data access;
- no Claude subagents.

Do not infer the exact remaining provider balance from these values, and do not start another paid Claude pass without a new owner decision and a new bounded deliverable.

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

The resumed pass additionally produced these uncommitted changes before the USD 10 cap stopped it:

- `app/konto/documents/DocumentPackageStatusScreen.tsx` and `.module.css` — applicant upload receipt and plain package status screen;
- `shared/i18n/document-package.ts` — package/status/support-translation copy for every configured applicant locale;
- `app/konto/CabinetRoute.tsx` — sends both the new package route and the obsolete applicant studio route to the receipt/status screen;
- `app/konto/documents/DocumentUploadScreen.tsx` and `.module.css` — compact per-file rows, aggregate progress and redirect to the receipt;
- `db/dossier/repository.ts` — applicant `document-packages` read model keyed by upload-session id;
- `db/dossier/support-conversation.ts`, `shared/contracts/support.ts` and `shared/ui/SupportConversationPanel.tsx` — source-preserving recipient-language support messages with an expandable original;
- `app/konto/AccountHomeR2.tsx` — removes the obsolete urgent-detention card while preserving operational priority server-side;
- `app/konto/IntakeR1.tsx` — preserves natural spaces while typing and normalizes at the save boundary;
- `shared/ui/WorkspaceShell.tsx` — reduces permanent applicant navigation to Today, Documents, Assistant, Team and Settings;
- `scripts/verify-translations.mjs` — registers the new translation catalog.

After Claude stopped, Codex mechanically replaced the six literal NUL bytes in `db/dossier/document-package.ts` with escaped `\\0` separators. This preserves the intended runtime separator and makes the source a normal text TypeScript file. The verified NUL count is now zero.

## What is not implemented

The Claude passes ended before these required parts were written or completed:

- applicant rendering of concrete open information requests on the receipt/status screen;
- staff API response shape and complete package-review route wiring;
- staff original-versus-proposed review screen;
- creation/download of the original bundle, clean per-document PDFs, proposed master package, inventory and page map;
- chat delivery state, attachments and information-request cards in the message timeline;
- response-upload linkage and `answered_pending_review` behavior;
- focused tests and a Claude-authored final handoff.

## Known unverified/invalid state

- No TypeScript check, migration check, unit test, build or browser check was run.
- The literal NUL-byte corruption is repaired locally and `git diff --check` passes.
- The new migration and large server modules have not received an integration, privacy, authorization or rollback review.
- The package worker currently submits operation `policy-classify`; compatibility with the existing private-AI operation contract is unverified.
- It is unverified that package job creation waits for every file in a multi-file upload rather than the completion of one isolation job.
- It is unverified that the proposed review action dispatch satisfies the existing claim/lease/qualification rules.
- The translation queue is now connected to ordinary support-message create/read paths, but compilation, migration compatibility, delivery failure behavior and scheduled recovery remain unverified.
- A focused translation verification command was attempted once after the resumed pass but could not start because this isolated worktree has no installed `node_modules` links; Node failed resolving the `typescript` package used by the repository loader. This is an environment/setup failure, not a passing or failing code result. No install or retry was performed.
- The resumed-pass files remain unverified until committed by Codex as a second WIP checkpoint.

## Exact next action

Do not merge this WIP.

When development resumes, continue in this exact worktree and branch. Reuse the same Claude session only after a new explicit owner decision about further provider spend, or let the authorized lead continue locally after the owner's Codex limit returns. Do not start another broad repository audit.

The first implementation steps are:

1. restore the repository's ordinary dependency links for this isolated worktree, without changing dependency versions;
2. run one focused TypeScript/import check to classify the partial backend and resumed UI;
3. verify migration `0040` against migrations `0027`–`0039` and existing D1 constraints;
4. finish the staff original-versus-proposed review workspace and connect every review action;
5. finish artifacts, request cards, response-upload linkage and `answered_pending_review` behavior;
6. run the single synthetic end-to-end acceptance flow specified in the plan;
7. only then inspect the full diff, commit a candidate, integrate by ordinary ancestry from `origin/main`, and release through the existing Codex-owned process.

## Closure condition

This branch becomes mergeable only when every required route is connected, the synthetic applicant/staff flow passes, all originals remain accounted for, translations preserve originals, required locales are complete, the staff—not the applicant—owns manual assembly, and Codex has reviewed and accepted the final diff. A schema or backend module alone is not completion.

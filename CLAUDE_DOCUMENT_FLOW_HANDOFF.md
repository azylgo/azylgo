# Claude document-flow implementation handoff

Updated: 2026-09-06 (Europe/Warsaw)

Status: **implementation candidate completed by Codex; pending commit, fast-forward publication and production smoke**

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

On 2026-09-06 one final resume attempt was made only to recover a bounded code result. It spent USD 3.47772775 and stopped with `Credit balance is too low`. No useful code was returned. Codex stopped the paid-provider path and completed the candidate locally; another Claude cycle is neither needed nor authorized by this checkpoint.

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

## Completion checkpoint

Codex completed and connected the missing vertical slice:

- a package-level job starts only after every file in an upload session is ready;
- private processing proposes a page-accounted package and a manual fallback preserves every original page;
- the public professional workspace and the Access-protected staff application both open the original-versus-proposed package review screen;
- review mutations require the current dossier revision and the reviewer's active lease;
- staff can correct page grouping, rotate pages, reprocess, approve with warning acknowledgement, or request a document, page, readable copy, or written answer;
- a requested upload is linked atomically to the request, moves it to `answered_pending_review`, and reopens staff work;
- the applicant timeline shows only concrete open or pending requests, links document requests directly to upload, and preserves source plus translated text;
- the broken support-message field parsing is corrected;
- account deletion now removes the new package and translation graph in foreign-key-safe order;
- release metadata, production workflows and control-plane manifests are aligned to schema `0040`.

## Verified state

- `git diff --check`: pass.
- TypeScript: pass.
- Localization: 13 locales, 27 catalogs, zero UI-copy and locale-architecture violations.
- Release manifest and full Cloudflare release schema: pass at `0040`, exact dossier suffix `0027`–`0040`.
- Focused migration, deletion, applicant request-upload, staff route/action and hierarchy checks: pass.
- Public and staff production builds: pass; the staff build contains `/reviews/[reviewId]` and the package-review assets.
- ESLint: zero errors (pre-existing warnings remain non-blocking).
- Strict Wrangler dry-run: pass for both public and staff artifacts.

The broad historical `tests/*.test.mjs` run is not a clean release signal in this Windows/pnpm checkout: old source-text tests still assert superseded v1.18 page placement, several unrelated private-AI fixtures are intentionally disabled or drifted, and direct `miniflare` imports are unavailable under pnpm's strict dependency layout. The run was not repeated. This is recorded separately from the passing affected-flow evidence above.

## Remaining release action

1. inspect and commit the candidate on `codex/claude-document-flow`;
2. fetch and require `origin/main` to remain an ancestor;
3. fast-forward `HEAD` to `origin/main` without force;
4. run the existing schema-0040 production path and verify the live public and staff health surfaces.

## Closure condition

The implementation is complete when the schema-0040 candidate is live and the public upload/status surface plus Access-protected staff review surface answer successfully. Any live account-specific defect found after that is a production bug to repair from the exact deployed commit, not a reason to restart product discovery or another paid review cycle.

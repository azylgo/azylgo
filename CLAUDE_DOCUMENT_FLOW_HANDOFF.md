# Claude document-flow implementation handoff

Updated: 2026-09-06 (Europe/Warsaw)

Status: **implemented and live in production at `1ae011f7271cb032fb8c6dfc238a7824f26cb9f5`**

## Requested outcome

Implement the approved end-to-end flow in `docs/implementation/production-cabinet-document-flow-correction-2026-09-05.md`: applicant uploads unsorted materials, private processing proposes a complete package, staff compares originals with the proposal and approves or requests missing material, and the applicant receives a localized status/request. Human staff chat remains separate from the assistant and preserves original plus translated messages.

## Checkout and base

- Worktree: `C:/Users/viach/Documents/ChatGPT/AzylGo Offline/azylgo-claude-document-flow`
- Branch: `codex/claude-document-flow`
- Production/source base: `7013a48f751e50d404ef1073c8a9cf5f6625f3d9`
- Live production commit: `1ae011f7271cb032fb8c6dfc238a7824f26cb9f5`
- Approved-plan commit: `f65adcaca386fd491a9b7d5b2a86d2695788ed41`
- No secret value, PII or real document was stored in this handoff or exposed to an external model.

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

## Production outcome

- Candidate `9b9149c9a5b4acc9e03259d70632b41176f179e1` was fast-forwarded to `origin/main`.
- Ordinary production run `33998753047` stopped before mutation because its old baseline rejects Queue bindings.
- Break-glass run `33999040399` stopped before mutation because the historical D1 drill belonged to the earlier control-plane plan.
- A new temporary-EU D1 restore drill completed successfully in run `33999241053`, attempt `1`, for plan digest `64f705b0e145eb4635ab51d9bc4f76c3fdb7de04a7b89b37fb679db8c51e3c64`.
- Break-glass run `33999308379` applied additive migration `0040`, then refused Worker publication because the rollback guard treated unchanged non-versioned topology as unverifiable. No new Worker code remained active after its rollback path.
- Release-fix commit `1ae011f7271cb032fb8c6dfc238a7824f26cb9f5` records each active Worker's build SHA and permits version rollback only after proving its non-versioned topology is byte-semantically unchanged from that published commit. Changed or unavailable topology remains blocked. Its focused test passed 3/3.
- Final owner break-glass run `33999819576` succeeded. It published audit, processing, export, deletion, maintenance, notifications, staff and apex, verified one active version at 100%, exact live `/healthz`, the full EU data boundary, owner staff bootstrap and the armed maintenance scheduler.
- Independent live health returned HTTP success with `buildSha` exactly `1ae011f7271cb032fb8c6dfc238a7824f26cb9f5`.
- The public authenticated route loads and redirects the current unfinished browser account to `/onboarding`. The staff review route is live behind Cloudflare Access and correctly redirects an unauthenticated browser to the staff login screen.

## Production AI inference verification — 2026-09-07

A one-shot production check used a synthetic, structurally realistic PNG containing no PII. GitHub Actions run `34065124713` / job `101572422946` kept the deployed application at exact build `1ae011f7271cb032fb8c6dfc238a7824f26cb9f5`. Signup, verification, onboarding, the live portal upload, R2 preflight and private Workflow dispatch all succeeded. The check did **not** reach inference or `needs_review`.

Cloudflare Workflow instance `pai_394f3f6522cc4819b3ae82e353fa6389` ended `Errored` after 5 minutes 1 second with `NonRetryableError: PRIVATE_AI_WORKFLOW_FAILED`. Its first `stage-and-submit-ocr-layout-attempt-1-try-1-1` step exhausted the exact 5-minute step limit with `WorkflowTimeoutError: Execution timed out after 300000ms`; no retry was configured at the Workflow-step layer. Worker observability confirms that its internal `GET /v1/capabilities` invocation was cancelled after `300239ms`. Because `stageAndSubmit` calls the capability check before reading the document object, no document bytes reached the private runtime and no model inference ran.

The GCP content-free logs identify the concrete failure mechanism:

- the gateway and all model services scaled from zero for this request;
- the gateway boundary returned 503 twice after its 120-second startup wait;
- OCR, translation and retrieval became ready earlier, while the GPU service repeatedly had no available instance;
- the GPU model eventually loaded successfully in `318142ms` and the gateway runtime reported started at `2026-09-06T22:58:11Z`, about 35 seconds after the Cloudflare Workflow step had already timed out;
- the third gateway-boundary request then completed after `79145ms` with HTTP 401. The request is signed before the proxy wait, while the runtime accepts only 30 seconds of HMAC clock skew. The checked-in 120-second proxy wait therefore guarantees a stale signature whenever backend readiness takes longer than 30 seconds.

This is a cold-start contract mismatch in two layers: the production GPU runtime can become ready, but its observed scale-from-zero startup is longer than the caller's five-minute mutation-step budget, and the proxy may hold a signed request four times longer than the signature-validity window. It is not evidence of malformed input or an OCR/model inference failure. A harmless but separate vLLM warning also showed an attempted safetensors repository lookup for the local artifact path; the same startup nevertheless completed successfully.

Cleanup passed without a second inference attempt. The document source object and any extracted object are absent, all synthetic analysis/profile/case rows are absent, the synthetic account is absent, the temporary mail route was removed, the late-write barrier passed, and no sensitive values were recorded. The content-free artifact is `9998808026`, SHA-256 `bf2b75acce333e4795fc9d78b8b1f1a5d585e733bce80a3714c2110ba1de588c`.

The verifier-only branch is `codex/production-ai-inference-check` at `1aba6a239edb3eda162c777944a49851210cf012`. It did not change `main` or deploy application code.

## Remaining limitation

Production document AI is **not end-to-end functional from a cold start**. The upload reaches the real private Workflow, but the capability handshake times out before the document is staged or model inference begins. The manual package fallback remains available, but it is not the requested automatic AI processing.

## Closure condition

Repair the cold-start contract without weakening the private boundary. A held signed request must return before the 30-second HMAC window, with headroom, so an unavailable runtime yields a prompt retryable 503 and every retry receives a fresh timestamp; the Workflow capability/staging step must also remain bounded while surviving the observed 5:18 GPU cold start. Merely extending the five-minute Workflow timeout does not fix the stale-signature 401. Keeping the GPU warm is a separate paid operational choice, not an assumed fix. After a relevant code/configuration change, run exactly one synthetic production inference and require `needs_review`, both durable receipts acknowledged, and exact cleanup. Do not repeat the unchanged paid inference path.

## Cold-start repair candidate — 2026-09-07

Requested outcome: make the existing production document upload complete real private-AI inference after a scale-from-zero start, then prove it once with the synthetic no-PII verifier. Observable acceptance remains `needs_review`, two durable acknowledged receipts, and exact cleanup. No real dossier or client data is in scope.

The candidate changes the Cloudflare private-AI boundary, not the GCP runtime or HMAC tolerance. Every signed VPC request now carries an abort signal and is cancelled after 20 seconds measured from signature issuance. This keeps the request safely inside the runtime's 30-second clock-skew window, converts a still-cold backend into the existing retryable 503 path, and generates a new timestamp, nonce and signature on every retry. Four internal attempts plus their fixed delays remain below 86 seconds, so the existing five-minute Workflow step can return a retryable result and the already implemented durable stage sleeps can span the observed 318-second GPU load. The release service smoke now permits eight minutes and a 95-second individual request, so it can verify the same cold-start behavior instead of rolling back after the former 90-second ceiling.

Focused evidence: private-AI boundary/config tests pass 14/14, the updated service-smoke contract passes 1/1, TypeScript passes, and `git diff --check` passes. The broader private-AI deployment fixture has six pre-existing failures caused by already-active manifests and a changed Cloudflare zone-query contract; it was not rerun as evidence for this fix. The repository-required Antigravity review was attempted once and is unavailable because that CLI is no longer authenticated; per the release loop guard it will not be retried or substituted with another paid model.

Active checkout/branch: `C:/Users/viach/Documents/ChatGPT/AzylGo Offline/azylgo-claude-document-flow`, `codex/production-ai-inference-check`. Next action: commit the candidate as an ordinary descendant of `origin/main`, fast-forward it to `main`, publish the route-free private-AI Worker once, and run exactly one production synthetic inference after the Worker is active. Closure requires successful cleanup even if inference fails.

## Existing-job availability repair candidate — 2026-09-07

The cold-start repair was deployed successfully in private-Worker run `34067552088`; its exact-version service-binding smoke passed after the real private runtime scaled from zero. The first post-release synthetic inference run `34067875958` then exposed a different failure and cleaned its entire fixture successfully.

Content-free GCP request logs distinguish the new cause. The document input was staged at `23:50:38Z`, the OCR job was accepted at `23:50:39Z`, and that same job completed at `23:52:43Z`. While it was running, every Cloudflare status poll was preceded by a fresh `/v1/capabilities` call. The model-readiness probe returned twelve 503 responses in three Workflow-step attempts between `23:50:40Z` and `23:52:05Z`; the Workflow therefore terminated before the already-running job completed. Existing job status is backed by the runtime's durable metadata store and does not require the model endpoint to be ready. Gating status, result retrieval and result acknowledgement on model readiness made a healthy in-flight job unobservable.

The minimal candidate preserves capability gating for the capability route, sealed dossier upload and new job submission, while sending status, result and acknowledgement directly through the same signed VPC boundary. No public route, HMAC rule, secret, storage boundary or model runtime changes. A focused contract proves all three existing-job routes remain reachable while capability readiness returns 503; the private boundary suite passes 13/13, TypeScript passes, and `git diff --check` passes. The broader application-bridge file still has its two previously recorded stale source-text/readiness-fixture failures; the affected staging and gateway integration checks pass and that unrelated block was not changed.

Active checkout/branch: `C:/Users/viach/Documents/ChatGPT/AzylGo Offline/azylgo-claude-document-flow`, `codex/private-ai-status-bypass-readiness`, based directly on `origin/main` at `44f4cfbb527a6c07b13d600301fe0baea18570a4`. Next action: commit, fast-forward to `origin/main`, deploy the route-free private Worker once, then run one new synthetic production inference because the code and failure hypothesis changed. Closure remains `needs_review`, both durable receipts acknowledged, and exact fixture cleanup.

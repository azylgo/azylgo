# Claude implementation task: applicant document flow and cabinet correction

Work only in this isolated worktree. The base is production source `7013a48f751e50d404ef1073c8a9cf5f6625f3d9` plus the owner's approved plan commit `f65adcaca386fd491a9b7d5b2a86d2695788ed41`.

## Required reading

Read, once and in this order:

1. `AGENTS.md`
2. `docs/codex-release-workflow.md`
3. `AI_DESIGN.md`
4. `docs/implementation/production-cabinet-document-flow-correction-2026-09-05.md`
5. Only the relevant files under `docs/design/` referenced by `AI_DESIGN.md`
6. The current upload, document assembly, processing-worker, staff review, support-conversation, applicant home/navigation/onboarding code and their directly related migrations/tests.

Do not broad-scan unrelated release history, old worktrees, provider setup, or production infrastructure.

## Outcome

Implement the complete approved product correction described in the plan. The applicant uploads disordered materials and never has to sort pages. Existing private processing prepares a proposed package; a staff member sees originals and the proposal, corrects/approves it or requests missing material; the applicant sees a clear status or localized request. Human team conversation remains separate from any assistant and is translated Polish-to-applicant-language and applicant-language-to-Polish while preserving originals.

This is implementation work, not another design review. Start editing after a bounded reading pass.

## Required vertical path

1. Preserve immutable original uploads and existing R2/D1/Queue boundaries.
2. Replace the applicant redirect to Document Studio with a receipt/status route. Never expose manual page grouping to the applicant, including AI failure fallback.
3. Extend existing assembly processing into a package-level, versioned manifest that accounts for every page and records proposed documents, order, rotations, duplicates/blanks, warnings, missing-page/document signals and contradictions. Reuse existing grounded/private-AI contracts; do not introduce an external AI provider.
4. Create/extend the existing review queue with a document-package review kind and staff-authorized actions: claim, correct, approve, request more material, and reprocess. Keep every mutation idempotent, encrypted and audited.
5. Add a staff package-review UI showing original and proposed packages with page provenance and an atomic approval action.
6. Connect structured document requests to the package and to the applicant's response upload. Uploading a response must not auto-close the request.
7. Add encrypted, asynchronous, source-preserving message translation. Staff writes Polish and previews/sends the applicant translation; applicant writes in the cabinet language and staff sees Polish, with the original always available. A translation failure must not lose the original message.
8. Make the team conversation look and behave like a normal chat: stable history, author/time/delivery, composer at the bottom, attachments/request cards, optimistic or preserved state on refresh failure, idempotent resend.
9. Apply the previously recorded cabinet corrections: remove the obsolete detention home card; keep attention cards conditional on real work; simplify applicant navigation; close the mobile menu after selection; preserve spaces while typing multi-part names; compact the upload list with clear aggregate/per-file status.
10. Add or update focused tests for the exact behavior. Do not create new release workflows or touch production configuration.

## Constraints

- Do not access secrets, environment files, production data, logs, Cloudflare, GitHub, real documents, or sibling worktrees.
- Do not push, merge, deploy, or alter `main`.
- Do not impersonate a lawyer with AI and do not automate submission to authorities.
- Do not silently delete duplicates, blank pages or originals.
- Do not put PII or document content in URLs, logs, fixtures or handoff files.
- Reuse current schema and components where sensible; add backward-compatible migrations only where the target requires durable new state.
- Required interface copy must use the declared localization architecture. Do not ship English as a substitute for required locales.
- Prefer a coherent working vertical slice over disconnected scaffolding. Do not claim completion for placeholders.

## Working boundary for this Claude session

You may read and edit files in this worktree. The host deliberately withholds shell, network, Git and production access. Write code and focused tests, but do not fabricate test results. Codex will run checks, inspect the diff, make the commit, merge and release later.

If the budget cannot cover every item, leave the worktree in a coherent state and create `CLAUDE_DOCUMENT_FLOW_HANDOFF.md` with:

- what is actually implemented;
- exact files changed;
- migrations added and compatibility assumptions;
- checks Codex must run;
- remaining work mapped to numbered plan requirements;
- any blocker that cannot be resolved from repository evidence.

Even if all items are implemented, create that handoff and clearly distinguish implementation from unrun verification.

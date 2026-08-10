# Working audit: interface UX and localization

**Baseline source:** `main` at `89cf4ec962e8ac7cceeaf9272d98c1c0882feeac`

## What the automated scan found

A heuristic scan of active application TSX, root metadata and content-pack fallback patterns produced **174 findings**:

- 95 possible raw JSX text nodes;
- 28 literal `aria-label` values;
- 25 literal `alt` values;
- 13 literal `title` values;
- 2 literal placeholders;
- 2 literal metadata values;
- 2 locale-specific rendering branches;
- 7 explicit English spread fallbacks in `app/content/auth-r1.ts`.

This is an inventory, not a verdict. Brand names, legal citations, example identifiers and TypeScript syntax can be legitimate literals or false positives. Every item still needs human classification before it becomes a change.

The largest concentrations were:

1. `app/konto/V127LegalWorkspace.tsx` — 39 findings;
2. `app/konto/V118ReviewQueue.tsx` — 14;
3. `app/konto/pisma/[draftId]/page.tsx` — 11;
4. `app/konto/sytuacja/page.tsx` — 8;
5. `app/navigator/page.tsx` — 8;
6. `app/konto/rekonstrukcja/page.tsx` — 7;
7. `app/konto/review/page.tsx` — 7;
8. `app/content/auth-r1.ts` — 7 English fallback constructions.

Confirmed structural problems include:

- the old landing rendered richer content only for `locale === "pl"`;
- `auth-r1.ts` builds non-English packs by spreading the full English pack and overriding only a limited subset;
- root metadata is a fixed English literal rather than locale-derived metadata;
- active protected-workspace prototypes contain visible Polish text directly in JSX;
- some onboarding/intake rendering still contains locale-specific branches rather than one keyed information architecture.

## Why this is not one giant patch

Landing, authentication, onboarding, protected case work and legal document preparation have different risk boundaries. A single repository-wide replacement would make review, regression diagnosis and language verification unreliable. Work therefore proceeds as bounded vertical slices. Each slice must improve one user journey while preserving auth, authorization, PII, legal-source and data-migration contracts.

## Release slices

### Slice 1 — public landing

- restore the complete product explanation;
- use one typed 13-locale pack with exact key parity;
- remove Polish-only content branches and English locale aliases;
- localize metadata;
- preserve registration, e-mail verification and onboarding behavior;
- add mobile, RTL and rendered-HTML regression checks.

### Slice 2 — registration and authentication copy

- replace English spread fallback with complete keyed locale packs;
- move the remaining provider CTA and literal accessibility labels to keys;
- keep Better Auth requests, errors, verification and reset state machines unchanged;
- test every locale for key parity and one understandable next action.

### Slice 3 — intake and onboarding UX

- inventory each question, confirmation and wait state;
- remove duplicate explanation and repeated decisions;
- prefer one question or one explicit decision per step where the existing data contract allows it;
- replace locale branches and visible literals with keys;
- preserve draft recovery, branching, completion and API payloads.

### Slice 4 — protected workspace and review queue

- key the visible V1.27 legal-workspace, review-queue and timeline copy;
- distinguish a task, draft, review and sent state consistently;
- keep legal sources, human-review gates and no-send-without-explicit-action rules unchanged;
- simplify each screen around one obvious next action.

### Slice 5 — remaining account, document and admin surfaces

- classify the rest of the scanner inventory;
- move genuine user-facing literals to semantic keys;
- allowlist deliberate brands, citations, example codes and technical-only labels;
- add a repository gate so new raw interface copy cannot silently return.

## Definition of done for an interface slice

A slice is complete only when:

- every visible sentence, label, placeholder, status and accessibility label comes from a semantic key or a documented literal allowlist;
- every supported locale has exact structural key parity and no hidden English alias;
- RTL uses the same information architecture with logical layout properties;
- mobile works from 360 px and content remains usable at 200% text zoom;
- the screen exposes one clear primary next action;
- save, share, print, send and submission states are not misleading;
- deterministic tests cover the preserved business and authorization contracts;
- machine-produced translations are not represented as professionally reviewed unless a competent language reviewer has checked them.

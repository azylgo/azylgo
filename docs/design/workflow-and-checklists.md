# Workflow and checklists

This is the working process ChatGPT/Codex follows when designing or changing AzylGo. It replaces generic design prompts. Apply it directly to the repository and the current task.

## 1. Understand the task

Before editing, inspect:

- the user's request and the product outcome behind it;
- the current route and nearby flows;
- localized content used by the route;
- existing components and styles;
- affected storage, permissions, privacy and legal/safety boundaries;
- loading, failure and mobile behavior already present.

Do not redesign from a screenshot alone when the implementation or content source is available.

For a new screen or substantial redesign, complete the compact brief in `screen-brief-template.md` in working notes.

## 2. Frame the product decision

Write down:

- user and context;
- job to be completed;
- one primary next action;
- deadline, uncertainty or safety risk;
- information required before acting;
- what can be safely postponed;
- who can see or change the data;
- success and failure meaning.

If these are unclear, infer the safest behavior from current product rules and mark assumptions in the implementation/PR summary. Do not invent legal certainty.

## 3. Choose an existing pattern

Look first in:

- `components-and-patterns.md`;
- `product-surfaces.md`;
- existing routes and component code;
- semantic tokens in `design-tokens.md`.

Reuse a pattern when task and risk match. Create a new component or variant only when the behavior, semantics or accessibility requirements differ.

Avoid copying a visually similar component whose product meaning is wrong.

## 4. Define all states

Before coding, list applicable states:

- initial;
- loading/saving/uploading;
- ready;
- empty;
- incomplete;
- validation error;
- system error;
- offline;
- blocked/permission denied;
- success;
- urgent;
- revoked/archived where applicable.

Use `states-motion-and-feedback.md` for behavior and copy.

## 5. Design mobile first

Start at `360px`.

Confirm:

- one clear heading and action;
- no horizontal scrolling;
- touch targets at least 44px;
- keyboard/mobile browser UI does not cover the action or errors;
- long labels wrap safely;
- side context becomes understandable top context;
- no essential information is removed.

Then expand to tablet and desktop. Use desktop width to improve hierarchy, not to add unrelated information.

## 6. Write the content with the interface

Do not build with placeholder copy and “fix wording later” for critical flows.

Check:

- plain language;
- exact action labels;
- uncertainty and sources;
- absolute dates for consequential deadlines;
- privacy and permission explanation;
- translations as complete messages;
- errors that explain recovery;
- no false guarantees or official implication.

Add or update localized content through the repository's content system rather than hard-coding user-facing strings in components.

## 7. Implement accessibly

Prefer native semantic HTML. Define:

- heading and landmark structure;
- programmatic labels and descriptions;
- keyboard behavior;
- focus after navigation, errors and dialogs;
- live-region behavior for asynchronous results;
- meaning without color;
- reduced-motion behavior;
- logical CSS properties for directionality.

Accessibility fixes that are required for the changed path are in scope; do not preserve a defect merely because it predates the task.

## 8. Protect sensitive data

Before finishing, inspect whether the change can expose:

- case names or document text in a global view;
- personal data in URLs;
- file contents in logs or analytics;
- sensitive details in notification previews;
- production data in fixtures/screenshots;
- broader sharing permissions than the user chose;
- stale content after access revocation or sign-out.

Use the minimum data necessary for the current view.

## 9. Review against the implementation

Inspect the actual rendered structure or code path, not only the intended design.

Confirm:

- the primary action is truly dominant;
- required explanation appears before action;
- all states are reachable and understandable;
- forms preserve data after error;
- status and dates have a source/confidence when needed;
- mobile collapse order matches reading/task order;
- no arbitrary colors, radii or spacing were added;
- new copy is localized;
- collaboration permissions are explicit;
- generated documents remain drafts until deliberately finalized/sent.

## 10. Validate proportionately

Documentation-only change:

- verify links, file names, contradictions and completeness;
- no application build required.

Content-only change:

- verify message schema/parity and affected page rendering when available.

UI/component change:

- focused route/component check;
- keyboard path;
- 360px and desktop layout;
- long localized strings;
- loading/error/empty/success states;
- relevant automated tests/lint/type checks.

Cross-cutting or release change:

- run the repository's coherent full validation once after the milestone is assembled.

Do not repeatedly run expensive full builds after each small edit when repository instructions say to validate at a checkpoint.

## Screen review checklist

### Product and safety

- [ ] The screen has one clear job.
- [ ] The next action is obvious.
- [ ] Urgent safety or deadline information appears before ordinary tasks.
- [ ] The interface distinguishes fact, user input, estimate and missing information.
- [ ] It does not promise a legal outcome.
- [ ] It does not imply that AzylGo is a public authority or law firm.
- [ ] A guest can still reach essential public/safety information without forced registration.

### Content

- [ ] Heading describes the user's task or result.
- [ ] Supporting copy explains why and what happens next.
- [ ] Buttons use specific verbs and outcomes.
- [ ] Legal terms are explained.
- [ ] Dates are unambiguous and absolute when consequential.
- [ ] Sources and freshness are visible where required.
- [ ] Errors explain recovery and whether data was saved.
- [ ] Success explains what did and did not happen automatically.

### Visual hierarchy

- [ ] One primary action dominates.
- [ ] Red is used only for critical/urgent/destructive meaning.
- [ ] Mint is used only for safe/protected/completed meaning.
- [ ] Status remains clear without color.
- [ ] Reading width is controlled.
- [ ] Cards are not nested unnecessarily.
- [ ] Typography and spacing use documented roles/tokens.
- [ ] The screen does not resemble a government portal or generic AI product.

### Components and states

- [ ] Existing semantic patterns were reused where appropriate.
- [ ] Initial and empty states are useful.
- [ ] Loading preserves context.
- [ ] Saving/uploading states are accurate.
- [ ] Validation is local and recoverable.
- [ ] Offline/system failures preserve work where possible.
- [ ] Blocked/permission states explain resolution.
- [ ] Success matches the authoritative system result.
- [ ] Notifications/history exist for consequential asynchronous changes.

### Accessibility

- [ ] Semantic HTML and heading order are correct.
- [ ] Entire flow works by keyboard.
- [ ] Focus is visible in every state.
- [ ] Dialog/menu focus behavior is correct.
- [ ] Controls have programmatic names.
- [ ] Hints/errors are associated with fields.
- [ ] Meaning does not depend on color, icon or hover.
- [ ] Text and controls meet contrast requirements.
- [ ] 200% text zoom and narrow reflow remain usable.
- [ ] Reduced motion is supported.
- [ ] Dynamic updates are announced appropriately without noise.

### Mobile and localization

- [ ] Works at 360px.
- [ ] No essential horizontal scroll.
- [ ] Touch targets are at least 44px.
- [ ] Long strings wrap without clipping.
- [ ] Fixed heights do not break translated content.
- [ ] Language change preserves route/work.
- [ ] Language selector includes a readable label; flags are secondary only.
- [ ] Logical properties and RTL behavior were considered.
- [ ] Complete messages are translated; strings are not concatenated.

### Privacy and collaboration

- [ ] Only necessary sensitive data is shown.
- [ ] No sensitive data appears in URL/log/demo/notification preview.
- [ ] Upload destination and processing state are clear.
- [ ] Sharing recipient, scope and permissions are shown before confirmation.
- [ ] Access can be reviewed and revoked.
- [ ] Actor and timestamp are preserved for consequential changes.
- [ ] Lawyer/team requests look like collaboration tasks, not official orders.

## Component review checklist

- [ ] Purpose and forbidden use are clear.
- [ ] Content anatomy is documented or obvious from API.
- [ ] Default, hover, focus, active and disabled states exist.
- [ ] Loading/error/success behavior exists where applicable.
- [ ] Native semantics are used where possible.
- [ ] Keyboard interaction follows platform expectations.
- [ ] Long content and mobile behavior are safe.
- [ ] Semantic tokens are used.
- [ ] No arbitrary variant duplicates an existing meaning.
- [ ] Sensitive data behavior is explicit.

## Public-page review checklist

- [ ] First screen says what AzylGo helps a person do.
- [ ] Examples are concrete and human-readable.
- [ ] Public information and account-protected capabilities are distinguished.
- [ ] Independence and privacy are explained specifically.
- [ ] Lawyer/helper collaboration is described in simple product language.
- [ ] Account creation is the primary CTA and sign-in is the secondary action.
- [ ] Images avoid pity, trauma and false official association.
- [ ] Product screenshots use fictional data and supported functionality.

## Navigator review checklist

- [ ] An active account/session is required before the flow begins.
- [ ] Immediate safety appears first.
- [ ] No identity or document upload is requested.
- [ ] No answers are persisted or sent under the current architecture.
- [ ] `Nie wiem` is available where uncertainty is legitimate.
- [ ] Results are ranked by urgency.
- [ ] Sources and limitations are visible.
- [ ] Navigator answers are not silently saved to a case.
- [ ] Copy/print/share occurs only after an explicit action.

## Collaboration review checklist

- [ ] Recipient identity is clear.
- [ ] Case/document scope is clear.
- [ ] Permissions use ordinary language.
- [ ] Broad access is not preselected.
- [ ] Pending, accepted, expired and revoked states exist.
- [ ] The case owner can see who has access.
- [ ] Requests become clear tasks with requester and due date.
- [ ] Comments/activity preserve author and timestamp.
- [ ] Notification previews avoid sensitive details.

## Generated-document review checklist

- [ ] Draft/final status is unmistakable.
- [ ] Missing and uncertain facts are visible before export.
- [ ] Preview can be reviewed and corrected.
- [ ] Generate/download does not silently send.
- [ ] Print layout is conventional and legible.
- [ ] No official seal, signature or issuing-authority implication is fabricated.
- [ ] Sources/instructions and next submission step are clear where known.
- [ ] Sensitive document content is not leaked into surrounding UI or telemetry.

## Definition of done

A design/UI change is done when:

- it solves the stated user task end to end;
- the next safe action is clear;
- mobile, keyboard and long-text behavior work;
- all realistic states are implemented;
- content, source, uncertainty and permission rules are satisfied;
- the relevant validation passes;
- documentation and reusable patterns are updated when a durable rule changed;
- the PR/change summary states what changed, why and any deliberate exception.

A screenshot of the happy path is not completion.
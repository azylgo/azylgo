# Product surfaces

AzylGo must feel like one product across public information, guided procedures, case work and collaboration. Each surface has a different level of density and trust responsibility, but uses the same language, tokens and interaction logic.

## Shared product promise

Every surface should help the person do at least one of these things:

- understand what is happening;
- see what is urgent or missing;
- prepare a document or answer;
- take the next safe action;
- share the right information with a trusted lawyer or organization;
- keep the case, documents, deadlines and communication in one understandable place.

Do not lead with technology. Lead with the user's task.

## Public site

### Purpose

The public site explains what AzylGo does, who it helps, why it can be trusted and what becomes available after registration. It is informational: it does not run Navigator, collect case answers, record voice, upload documents or begin case work.

### Required story

1. Plain product promise.
2. Concrete examples of help.
3. How it works, step by step.
4. Clear boundary between public information and account-protected product work.
5. Privacy and independence from public authorities.
6. Collaboration value: connect a lawyer or helper, exchange documents and track the case in one place.
7. Account creation as the primary action and sign-in as the secondary action.
8. A clear in-Poland scope boundary and a dedicated offer for lawyers, representatives, foundations and organizations.

### Design character

- Warm, confident and spacious.
- Strong typography is allowed.
- Use real product UI or simple explanatory diagrams rather than abstract AI imagery.
- Avoid a wall of feature cards.
- Trust statements must be specific and verifiable.

### Primary calls to action

Use concrete labels such as:

- `Załóż bezpieczne konto`
- `Zaloguj się`
- `Utwórz konto prawnika lub pełnomocnika`

Avoid `Rozpocznij podróż`, `Odkryj możliwości` and other vague marketing language.

## Practical-help content

### Purpose

Give an immediate first step for everyday problems without forcing account creation.

### Structure

Each topic should contain:

- the situation in the user's words;
- what to do now;
- what to prepare;
- what not to do;
- when the situation becomes urgent;
- a relevant AzylGo module;
- official or trusted sources and freshness date.

Make the first instruction useful even on a weak connection and without JavaScript when feasible.

## Guest Navigator

### Purpose

The Navigator is an account-protected triage and orientation tool. It checks immediate safety, urgent legal action and basic needs before ordinary issue diagnosis. Under the current architecture its answers remain in memory and are not added to a case automatically.

### Non-negotiable boundaries

- Require an authenticated account before the flow begins.
- Do not ask again for identity that is already available from the account unless the current task requires confirmation.
- Do not accept or upload documents inside the Navigator.
- Do not persist Navigator answers in cookies or browser storage unless the product owner explicitly changes this architecture.
- State clearly when Navigator answers are not yet saved to the case.
- Do not present the result as individualized legal advice.
- Always allow `Nie wiem` when uncertainty is realistic.

### Flow order

1. Immediate life/health safety.
2. Detention, removal/deportation or a running deadline.
3. Shelter, food and basic needs.
4. Procedure stage and official correspondence.
5. Documents, payments, work and address.
6. Ranked plan with actions for today, the next 48 hours and later.
7. Optional handoff summary that the user deliberately copies, prints or shares.

### Result design

- Rank actions by urgency; do not dump all findings equally.
- State why each item appears.
- Include exact next steps and relevant module links.
- Show sources and the limitation of the result.
- Do not automatically save the answers to a case.

## Registration and sign-in

### Purpose

Explain the value and trust boundary before asking for credentials.

### Registration principles

- Keep the first step minimal.
- Collect given name(s) and family name(s) in separate fields and allow multiple names in each.
- Let the person clearly choose whether they manage their own case, act as a representative/helper or register as a lawyer.
- Explain what an account enables: saved cases, documents, deadlines, reminders and collaboration.
- Do not imply that registration is required for emergency or basic public information.
- Password and authentication requirements are visible before submit.
- Recovery paths must be understandable and privacy-safe.
- Avoid social-pressure copy such as `Nie trać postępu`, unless progress would genuinely be lost and this is explained honestly.

### Sign-in principles

- Keep the page focused.
- Offer password recovery without revealing whether an account exists.
- Explain unexpected security steps.
- Do not expose a case name or sensitive details on a shared-device sign-in screen.

## Account home

### Purpose

Tell the user what requires attention now.

### Recommended order

1. Critical safety/deadline alert, if any.
2. One next-action card.
3. Requests or comments from a lawyer/team member.
4. Active cases with nearest deadline and missing items.
5. Recent documents/activity.
6. General guidance and settings.

Do not start with generic greetings, vanity statistics or a decorative chart.

### Empty account

Show a choice between:

- starting a new case;
- adding an existing case or document;
- using public practical help;
- inviting a trusted helper later.

Explain what will be saved before collecting data.

## Case workspace

### Purpose

A case workspace is the single understandable place for the case status, actions, documents, deadlines and collaboration.

### Header

Show:

- human-readable case name/type;
- current stage and confidence/source;
- nearest deadline;
- next recommended action;
- access/collaboration status;
- last meaningful update.

### Main navigation

Prefer a small stable set:

- `Podsumowanie`
- `Dokumenty`
- `Terminy`
- `Zadania`
- `Wiadomości` or `Współpraca`
- `Historia`

Do not expose the database model as navigation.

### Summary

The summary prioritizes:

1. urgent actions;
2. missing information/documents;
3. next procedural step;
4. lawyer/team requests;
5. supporting history and sources.

### Case status

Status must say both what is known and where it came from:

- confirmed from a document;
- entered by the user;
- suggested by AzylGo from answers;
- waiting for lawyer review;
- unknown.

Never silently upgrade an estimate to a fact.

## Case creation

### Purpose

Create the smallest useful case record without making the user recreate a complete legal file.

### Flow

- Ask the case type or problem in ordinary language.
- Ask only information needed to choose the next module and identify urgent risk.
- Allow a draft with missing details.
- Explain which data can be added later.
- End with a clear summary and next action.

A long intake interview belongs in a dedicated guided module, not the initial creation dialog.

## Documents

### Document library

Users should be able to:

- see documents by case and type;
- distinguish originals, copies and AzylGo-generated files;
- see processing/review status;
- rename safely;
- control sharing;
- open, download or remove according to permission;
- understand failures and retry.

### Upload flow

Before upload, explain accepted formats, maximum size, privacy and intended recipients. After upload, show progress, result and whether the document is merely stored, processed, reviewed or shared.

### Sensitive previews

- Hide document content from global dashboards and notification previews.
- Use neutral placeholder/demo data in public UI.
- Consider explicit reveal for highly sensitive documents on shared devices.
- Never include real document text in analytics or error telemetry.

### Document preparation

Use a reviewable sequence:

1. explain the document and when it is useful;
2. collect required facts;
3. show missing/uncertain items;
4. preview the document;
5. allow corrections;
6. export or deliberately share;
7. preserve a version/history when the product supports it.

Generation is not submission.

## Deadlines and reminders

### Deadline record

Each consequential deadline contains:

- title and related case/document;
- exact date/time and timezone when relevant;
- trigger event;
- calculation/source;
- confidence;
- owner/responsible person;
- reminder schedule;
- next action;
- history of changes.

### Reminder design

- Let the user choose or understand the channels.
- Default reminders should reflect consequence and preparation time, not engagement goals.
- Do not reveal sensitive details in email subject lines, SMS or lock-screen notifications.
- A changed deadline must create an explicit activity item and, when important, a new notification.
- Marking a reminder complete is not the same as completing the legal action.

## Tasks

Tasks translate guidance or collaboration requests into concrete work.

Show:

- action-oriented title;
- related case/document;
- requester or system origin;
- due date and urgency;
- completion criteria;
- primary action;
- status history.

Avoid abstract tasks such as `Dokumenty`. Use `Dodaj brakującą stronę decyzji`.

## Notifications and inbox

### Inbox order

1. urgent deadline/safety changes;
2. direct lawyer/team requests;
3. document review results or failed actions;
4. ordinary comments and completion confirmations;
5. product updates only when separately consented.

### Read state

Unread is not automatically urgent. Use a dot/count for unread and semantic status for importance.

### Notification detail

The detail view should link directly to the affected case, document, comment or task and state what response is expected.

## Lawyer and team collaboration

### Product promise

The case owner can connect a lawyer, foundation worker or trusted helper, share the right documents, receive requests and follow what is happening without moving the whole case across email and messaging apps.

### Access principles

- The case owner sees who has access and at what level.
- Permissions are understandable and scoped to a case or selected documents.
- Access can be revoked.
- Invitations identify the recipient and expire when appropriate.
- Sensitive actions create an activity record.
- The product distinguishes professional role claims from verified identity/status when verification exists.

### Collaboration home

For the case owner, show:

- who is connected;
- latest comment/request;
- tasks waiting for the owner;
- documents recently shared or reviewed;
- access management.

For the lawyer/team member, show:

- cases requiring attention;
- deadlines and requests;
- new documents;
- unresolved comments;
- permission limitations.

Do not make ordinary users navigate a dense law-firm dashboard.

### Comments and requests

- Anchor comments to a case, document or task.
- Preserve author and timestamp.
- Use plain text by default; attachments follow document security rules.
- A request becomes a task for the recipient when a response is required.
- Resolve/close states remain visible in history.
- Do not use chat-style ephemeral behavior for consequential instructions.

### Sharing flow

1. Choose recipient from a trusted contact or verified email.
2. Choose case/document scope.
3. Choose understandable role/permissions.
4. Review exactly what will be visible.
5. Send invitation.
6. Show pending state and expiry.
7. Notify when accepted.
8. Allow revocation and record it.

Never preselect broad access merely to reduce clicks.

## Profile and settings

Group settings by user intent:

- personal/contact information;
- language and communication preferences;
- security and active sessions;
- notification channels;
- data/privacy controls;
- connected people/organizations;
- account deletion/export.

Consequential privacy actions need explanation and confirmation. Language change remains easy and must not be buried under security settings.

## Generated letters and printable outputs

### Interface around the document

The surrounding application explains:

- what the output is;
- whether it is a draft;
- which facts are missing or uncertain;
- what the user should check;
- how to sign/send/submit when known;
- that AzylGo is not the issuing authority.

### Print view

- Use conventional, legible document typography.
- Remove app navigation and decorative backgrounds.
- Keep draft/warning labels in the print/PDF when necessary.
- Use page breaks that do not separate headings from content or signatures from labels.
- Do not insert marketing into legal documents.

## Public demo content

- Use invented, obviously non-real names and data.
- Do not reproduce a real user's story.
- Avoid dramatic trauma narratives.
- Demonstrate the product through ordinary tasks and concrete outcomes.
- Never ship screenshots or fixtures containing production data.

## Cross-surface consistency

The same concept uses the same term everywhere. For example, do not alternate among `sprawa`, `proces`, `teczka` and `projekt` unless they describe genuinely different things.

The same status, deadline and permission vocabulary should appear in:

- list rows;
- detail headers;
- notifications;
- emails;
- generated summaries;
- collaboration activity.

When the short version must differ, preserve the underlying meaning.
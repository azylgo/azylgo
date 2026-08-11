# AzylGo product critique brief for Claude

Date: 2026-08-11

## Purpose

Critique a product concept for AzylGo, a multilingual digital guide for people already in Poland who are seeking or have sought international protection. The target user may have low literacy, low digital confidence, trauma, weak internet, a cheap mobile phone, little privacy, and no understanding of Polish administrative vocabulary.

This is not a request to create another catalogue of forms or a generic AI chat. The product must help a person understand whether their procedure is currently safe, recognise life changes that require action, produce legally correct Polish documents, and keep tracking what happens after the document is downloaded.

## Binding constraints

- Mobile first; critical journeys must work at 360 px and on weak connections.
- The person communicates in their own language using text, voice or document photos; official submissions are produced in Polish.
- True RTL for Arabic, Dari/Farsi, Pashto and Urdu.
- Do not use flags as language identifiers.
- AzylGo is independent and must not look like a government authority or promise legal outcomes.
- Initial triage and simple one-off documents can work without registration. A profile is needed for persistence, reminders, multi-step work and professional transfer.
- Registration may open a persistent account, but a long intake interview or document upload must not block access to the account workspace. The person can answer or upload later and resume without losing work.
- Ask only for facts required for the person's current safe action. Every non-critical question must allow an honest "I do not know" or "later" path without manufacturing an answer.
- Show one concrete next action, not a dashboard full of equal alerts.
- Official forms, free-form submissions and AzylGo instructions must remain distinct.
- High-risk cases such as negative decisions, imminent or uncertain deadlines, detention/deportation, medical crises and contradictory status require human review or escalation.
- LLM output cannot itself be the legal rule engine. Current official sources, versioned rules and deterministic gates are required.
- A PDF is not completion. The system must continue through signature, sending, proof of submission, delivery, expected response and follow-up.

## Verified phase-1 procedure facts

The first verified legal package contains five procedures for people outside detention during an international-protection procedure:

1. Address notification: an UdSC administrative template exists but is not a statutorily exclusive form. Routing depends on which authority is currently handling the matter; notifying UdSC does not necessarily notify Rada do Spraw Uchodzcow, Straż Graniczna or WSA. Failure to update an address does not directly cancel residence rights, but correspondence sent to the old address can be legally effective and can lead indirectly to missed interviews or appeal deadlines.
2. Cash assistance outside a centre: separate templates exist for a single adult, family and minor. The date on which current assistance began matters because of transitional rules before/after 1 January 2026. Manual legal review is currently required.
3. Overdue cash payment WUŚ-7: a form exists. Under the newer regime, two consecutive uncollected calendar months can trigger serious consequences, so follow-up matters.
4. Subsequent/replacement TZTC: a mandatory official form exists, with photo and signature requirements. A lost document must be reported within three days. Current web practice and statutory timing language are not perfectly aligned.
5. Work certificate under article 35: no official application form exists. AzylGo may generate a free-form request but must not label it an official form. Eligibility cannot always be calculated as application date plus six months because of the 30 September 2025 to 4 March 2026 suspension period and other conditions.

## Observed user problem

People do not think in form names. They say:

- "I moved."
- "The money did not arrive."
- "I received this letter."
- "My card expires."
- "I lost my job."
- "I do not know if everything is okay."

The current address-form start screen already assumes the user knows they need an address notification. It shows four legal consequences before action, uses Polish and a Polish flag, visually highlights an informational card as if it were a choice, and contains an overstated claim about possible loss of residence rights. It is visually polished but still behaves like a form portal.

The current authenticated self-service flow has a second structural problem. Opening the account starts a long intake (location, housing, procedure, return decision, identity, citizenship and phone). Completing that flow replaces the account with a document-package screen. The copy says that documents may be added later, but the person still cannot reach an ordinary workspace without passing through the interview and document stage. Resumability exists technically, yet the intake remains a gate rather than optional progressive case reconstruction.

## Independent product hypothesis developed before consulting Claude

### Product promise

The primary user question is not "Which form do I need?" It is "Is my situation okay, and what should I do now?"

AzylGo should be a continuous procedure guardian. Internally it can be described as a life-to-law engine: it converts real-life events and documents into verified procedural duties, ordered tasks and submission packages.

### User-facing objects

The user sees:

- Today: the one action that matters now, or a careful statement that no urgent action is known based on the information available.
- My situation: plain-life areas such as address, documents, case and letters, money/support, work, family, health/safety.
- Tell AzylGo what changed: persistent text, voice and photo input.
- Documents: received documents, generated submissions and proof of sending.
- Help/profile: personal facts, permissions, language/audio preferences and people with access.

The user does not see a catalogue of thirty forms as the primary navigation.

### Minimum-entry and progressive reconstruction model

The account becomes usable after the minimum security and account facts needed to create it. A full legal profile is not an activation condition.

On first entry the person may choose one immediate path:

- tell AzylGo what they need now;
- add a letter or document;
- enter the workspace and do this later.

If the person defers intake or documents, the workspace must not pretend to know the case. It should say in plain language: "We have not seen your letters yet, so we do not know the current stage of your case. You can already use your account. Add documents when you are ready and we will update what we know."

Unknown information is not an error state and not an urgent red alert. It is a visible knowledge boundary with one proportionate next action. The system may restrict only the specific feature that genuinely requires a missing fact. For example, it may refuse to calculate an appeal deadline without the decision and delivery date, while still allowing the person to store a contact, report a move, ask a question or add documents later.

The unfinished setup is a resumable work item inside the workspace, not a modal or redirect that takes the workspace away. It remembers the exact next unanswered question and can be continued from a calm card such as "Continue checking your situation". It must not repeatedly demand the same missing material on every visit.

Every proposed question must pass four tests:

1. Which concrete current user action changes because of this answer?
2. Why can the question not wait until that action?
3. Can the fact be reused from an existing answer or extracted from a document for confirmation?
4. What safe behaviour follows if the person says "I do not know" or "later"?

If the product cannot answer these, the question does not belong in onboarding.

### Four ways the system discovers a need

1. Event reported by the person in ordinary language, voice or a quick action: moved, received a letter, lost a document, payment missing, job lost, etc.
2. Document-derived event: OCR/classification of a photographed letter, decision or ID, followed by explicit confirmation.
3. Time-derived event: approaching document expiry, expected payment, expected authority response, six-month work threshold or a known appointment.
4. Targeted health check: one to three high-information questions chosen from stale, missing or expected facts, such as "Do you still live at this address?" or "Did the money arrive this month?" This is not a recurring full questionnaire.

### State model

Avoid a numerical legal-health score. Each material area has one of four states:

- Confirmed: current fact is known, source and verification date exist.
- Waiting: the next event depends on an authority or provider.
- Needs checking: a required fact is missing, stale or contradictory.
- Action needed: a verified rule produces a concrete task and due date/urgency.

Home can say "We do not see an urgent action today based on what we know" but must never guarantee "everything is fine" when information is incomplete.

### Profile model

The profile is not a long onboarding form. It is living factual memory built progressively from user answers and document scans. Each fact should carry value, valid-from/valid-to, source, confidence/status, last-confirmed date, sensitivity and affected workflows. Reuse a fact only when still valid; ask the user to confirm stale or contradictory facts at the point of use.

### Form/document engine

Every supported procedure needs a versioned procedure definition containing:

- everyday triggers and synonyms;
- eligibility and exclusion gates;
- affected authorities and related workflows;
- required facts and how each is obtained;
- plain-language questions in each supported language;
- mapping from canonical facts to official fields or free-form Polish text;
- required attachments, signatures and submission channels;
- human-review threshold;
- confirmation/comprehension check;
- post-submission tasks, expected result and follow-up triggers;
- official sources, verified date and form checksum/version.

The plain-language interview must not be a literal translation of the Polish form. Factual fields are mapped directly. Narrative answers retain the original user wording, a normalised fact representation and the proposed Polish text. Before finalisation, the person sees a back-translated summary and can correct it. High-risk narratives require professional review.

### Example: "I moved yesterday"

1. System reflects its understanding: "I understand that you changed where you live. Is that right?"
2. Retrieve old address and current known proceedings/authorities.
3. Ask only missing questions: new residence, correspondence address, effective date, household members, representative for service.
4. Show a plain result: who must be informed and why. If several authorities are involved, prepare a multi-recipient action pack rather than one UdSC form.
5. Generate the correct Polish document(s), separate AzylGo signing/sending instructions and envelope/addressee information.
6. Ask the person to review the facts in their own language.
7. Track print/sign/send, upload of posting receipt, delivery and later correspondence/payment.
8. Update the profile only after the user confirms the new fact; preserve the old address in the timeline rather than overwriting history.

### Home concept

The first card is a situation check, not a form:

"Today we do not see an urgent action. Checked from the information we have on 11 August."

Below it:

- one action or one unknown, never several equal CTAs;
- a large "Tell us what changed" input supporting voice/photo;
- compact current facts: address, current document, expected next event and money/support state;
- audio playback for the screen summary;
- a clear way to say "I do not know" or ask a helper.

### Safety architecture

- LLM detects candidate intent and extracts candidate facts; deterministic versioned rules decide required actions.
- The user confirms what the system understood before a workflow starts.
- Facts from the user, OCR, a professional and system inference remain separate.
- Rules with material updates trigger re-evaluation of affected active profiles, but not automatic legal conclusions without review where risk is high.
- Notifications contain minimal sensitive detail for shared phones.
- Every action has a fallback for low literacy or inability to complete digitally: audio, helper handoff, print path or human escalation.

## Problems this concept may still have

- False reassurance when the system cannot observe government case status.
- Alert fatigue or anxiety from periodic checks.
- Wrong intent classification from short voice messages.
- Reuse of outdated profile facts.
- Translation changing legally material meaning.
- A chat interface becoming verbose, unpredictable or difficult to navigate.
- Rules becoming stale or incomplete across authorities.
- The user downloading a PDF but not signing/sending it correctly.
- Shared-device privacy and unsafe notifications.
- Too much hidden system complexity making explanations opaque.
- A home screen that overclaims continuous monitoring without data integrations.

## What I need you to do

Act as a hostile but constructive product reviewer with expertise in service design, low-literacy UX, multilingual/RTL systems, legal workflow products and safety-critical AI.

1. Give a clear verdict on the life-to-law / continuous procedure guardian model.
2. Identify at least ten concrete failure modes, prioritised by harm and likelihood.
3. Challenge the information architecture and propose a simpler home screen if needed.
4. Decide whether chat should be the main surface, a universal input, or something else.
5. Critique the four discovery channels and the proposed health-check approach.
6. Critique the canonical fact/profile model and explain what must be immutable, time-versioned or re-confirmed.
7. Critique the procedure-definition schema for scaling from 5 to 30+ applications/actions.
8. Walk through the address-change example and identify every place the user could still fail.
9. Propose the smallest coherent MVP that validates the architecture without becoming another form portal.
10. Stress-test the minimum-entry model: which facts, if any, must block workspace access; which capabilities may be gated later; and how should an account with no documents express uncertainty without nagging or false reassurance?
11. State which parts of the concept should be rejected, not merely improved.

Do not give generic encouragement. Do not invent Polish legal rules. Distinguish product reasoning from legal facts that require validation.


## Implementation decision now under review

There are currently no portal users and no production user data. Backward compatibility with the existing intake-gated model is not required. Database migrations and schema replacement are allowed if they produce a cleaner architecture.

Current implementation facts:

- `/konto` renders the long `V118Onboarding` instead of the account home until onboarding is completed.
- A self-service `person_profiles` row is currently created only when an onboarding draft is first saved.
- Document upload requires that profile ID, so the interface cannot offer uploads before the intake creates the profile.
- Once onboarding is complete, `/konto` jumps directly into several dense legal/document workspaces.
- Existing tables already distinguish unknown location/status, onboarding draft/completed status, source/confidence for observations, documents, tasks and proceedings.

Proposed first complete implementation slice:

1. Create an empty personal workspace/profile automatically for an applicant account without requiring legal intake.
2. Render one stable account home immediately after sign-in.
3. Treat onboarding as a resumable task inside that home; allow “later” and preserve the exact step.
4. Allow document upload from the account home even when onboarding is incomplete.
5. When there are no documents or completed intake answers, state calmly that AzylGo does not yet know the case stage.
6. Show one primary action chosen from real urgent evidence; otherwise use “add a document” as a useful suggestion, not a blocking demand.
7. Keep advanced legal maps and case reconstruction behind contextual links until enough facts exist.
8. Preserve safety triage access, language switching, keyboard use, RTL, 360 px layout, weak-connection states and explicit privacy boundaries.

Please review this as an architecture and migration decision. In particular:

- Should the empty account be represented by a placeholder `person_profiles` row with unknown/empty facts, or by a separate workspace/subject record that later gains a legal profile?
- Which invariants must replace the current `onboardingCompleted` gate?
- Which API operations should provision a profile and which must remain read-only?
- What is the smallest migration and rollback strategy given that no user data exists?
- Identify privacy, authorization, duplicate-profile, race and idempotency risks.
- Give a concrete recommended data model and release sequence, not only UX commentary.

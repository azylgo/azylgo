# AzylGo — offline product-discovery checkpoint

Status: working source of truth for continuing the product interview in a new, shorter conversation  
Updated: 2026-08-21  
Language: Russian, with Polish legal and procedural names preserved  
Repository: azylgo/azylgo  
Source conversation: https://chatgpt.com/c/6a7b474a-e398-83eb-ac2b-803c5bcd8bc1

## 1. Purpose

This file replaces the need to reload the long ChatGPT conversation. It records:

- what has already been decided;
- which rules come from the product owner’s legal practice;
- which rules were independently verified in official sources;
- which questions remain genuinely open;
- the exact next action for a new conversation.

This checkpoint is documentation only. It does not change production behavior, routes, the landing page, Cloudflare configuration, database schema or deployment.

## 2. Working method agreed with the owner

- Ask all questions for one thematic block in one batch. Do not ask them one by one.
- Do not ask the owner for facts that can be checked in official sources or official forms.
- The owner supplies professional practice, exceptional cases and the actual sequence of actions.
- Codex independently verifies laws, deadlines, current authority guidance, form versions, submission addresses and required attachments.
- Preserve official authority forms. Do not recreate an “equivalent” form when an official template exists.
- Distinguish verified law, current authority guidance, professional practice and estimates.
- The user is a lawyer; communicate directly and do not explain elementary legal concepts.
- Finish a block after answers unless a real contradiction or missing operational choice remains.
- Existing AzylGo is the product. Do not create a replacement landing page, separate duplicate application or unrelated domain.
- For implementation, edit the current repository and use the current production architecture.

## 3. Product model established during discovery

AzylGo is not merely a form generator. It must diagnose a life event, reconstruct the person’s procedural state, create the correct documents and tasks, preserve proof, monitor the result and escalate when human legal review is required.

A complex life event may orchestrate several existing procedures. It must not be forced into one linear “question → form → sent → complete” flow.

Minimum universal lifecycle:

1. Person describes a problem in ordinary language.
2. AzylGo collects only the facts needed for this problem.
3. The system classifies the problem and urgency.
4. It prepares official forms or free-form drafts under the correct authority rules.
5. It creates tasks, deadlines, reminders and proof requirements.
6. Routine actions can be prepared for the person.
7. High-risk procedural actions are routed to human review.
8. A scenario closes only after the real-world outcome or a documented handoff.

## 4. Completed block: missing social-assistance payment

### Scope

Person is in the international-protection procedure and lives outside an open reception centre.

### Entry statement

Typical user statement: “Мне не пришли деньги”.

### First division

- Money was never received.
- Payments were received before and then stopped.

### Facts to reconstruct

- Was an application for monetary social assistance submitted?
- Is there a document confirming submission, or only the person’s statement?
- Was an UdSC decision received?
- When was it issued and/or delivered?
- Which address was supplied for payment delivery?
- Did the person move?
- Did the person check the post office?
- Was there an awizo?
- Was the postal order returned?
- Are apartment number and other address elements complete?

### Professional-practice timing model

The owner’s practical heuristic, not a statutory deadline:

- a decision before approximately the 15th may enter the current payment cycle;
- a decision on or after approximately the 15th will more likely enter the next cycle;
- after the expected dispatch/payment point, allow approximately four days for Poczta Polska and awizo;
- after UdSC responds to the recovery package, wait up to 30 days for the money, then check the post office again.

Do not convert these heuristics into guaranteed dates.

### First practical action when money and awizo are missing

Go to a Poczta Polska branch with TZTC and ask whether a postal order is waiting. The person does not need to know a specific branch in advance. In the owner’s practice, payment may be available even without the awizo.

The explicit official Poczta identity-document list does not clearly name TZTC. Product copy must therefore distinguish the owner’s practice from an official guarantee.

### If the post office has no transfer

Prepare simultaneously:

1. pismo ogólne asking for the reason, payment address and postal-order number;
2. WUŚ-7 application for payment of arrears / zaległe świadczenia;
3. address correction/notification if the address is incomplete, incorrect or outdated.

### Address-related causes already identified

- person moved;
- change was notified too late;
- old social-assistance form did not capture a separate payment address;
- address is incorrect;
- apartment number is missing;
- no awizo was left.

### Follow-up and closure

- An UdSC letter is not proof that money was received.
- After the response, keep the scenario open and wait for the payment.
- If no payment arrives after the follow-up window and another post-office check, route to a lawyer.
- Close only when money was actually received or the matter was formally handed to a lawyer.

### Important product rule

Absence of a valid TZTC must not block intake or the social-assistance diagnostic. TZTC is a source of identity data, not a universal gate.

## 5. Completed block: address model

AzylGo must keep three conceptually separate addresses:

1. actual residence address;
2. correspondence/service address;
3. social-assistance/payment-delivery address.

They are often identical but must not share one mutable value.

### UX rule

Use a repeated “same as / different” pattern. Each address has its own history and effective date.

### Validation

- normalize street, building, apartment, postal code and locality;
- detect that an address is in a multi-unit building and require an apartment number when appropriate;
- ask for a photo of a building sign or location only if there is uncertainty or conflicting address data;
- do not demand decorative evidence when the address is already unambiguous.

### Procedural consequence

When a change is relevant, prepare the correct notification and update the related delivery processes, including TZTC and social assistance.

Do not use the inaccurate statement that failure to notify an address change automatically causes loss of residence rights. The safe verified statement is that correspondence may go to the old address, be treated as delivered and cause a deadline to be missed.

## 6. Completed block: TZTC

### First TZTC

Owner’s practice:

- issued automatically by Straż Graniczna during the international-protection application;
- usually handed over immediately;
- first document is a green paper certificate, not the later card-like document;
- Straż Graniczna takes the photograph, fingerprints and procedural data;
- there is no separate AzylGo application flow at this stage;
- people normally do not reach AzylGo before this step;
- check at least the given name and family name immediately.

Family rule:

- each adult receives their own TZTC;
- minor children are included in the parents’ certificates;
- official law also permits a separate certificate for a child over five on a parent’s request.

Official correction:

- the first ordinary TZTC is valid for 90 days, not six months;
- a special certificate for a person returned by another Member State under the statutory branch may be valid for 10 days;
- subsequent TZTC documents are issued for six months.

The product must use the official durations and may separately record the owner’s practical observation.

### Subsequent TZTC

- Treated as renewal/extension in the user experience.
- One official application procedure and one official form.
- Application can be sent by post or submitted personally at Taborowa 33.
- One adult completes one application for themselves; minor children remain included under the applicable rules.
- Attach one current photograph taken no earlier than six months before filing.
- An old photograph must not be reused when it exceeds that limit.
- A copy of the old TZTC may be attached.
- No issue fee.
- Ready TZTC is sent by post to the address stated in the application.
- No personal collection.
- Completion means actual receipt of the correct new document.

### Current 2026 operational timing

UdSC announced on 2026-04-20 that processing currently takes approximately two months and asked applicants not to file earlier than two months before expiry because earlier applications would be left without consideration.

Product behavior while that notice remains current:

- first reminder approximately three months before expiry;
- enable the application at the current accepted filing point, two months before expiry;
- show the rule as time-sensitive authority guidance;
- revalidate the UdSC notice before release and periodically afterward;
- if two months pass without a document, prepare a written status request;
- telephone and e-mail are not used for person-specific document status; personal inquiry or a written postal request is used.

### Data captured from TZTC

At minimum:

- document number;
- given name(s);
- family name;
- date of birth or recorded age;
- parents’ names;
- place and country of birth;
- citizenship;
- issuing authority;
- issue date;
- expiry date;
- included minor children;
- scan/image provenance and user confirmation.

### Waiting state

If the old document expires before the new document arrives, there is no substitute document automatically available. The owner’s practical instruction is to keep the old TZTC. Product copy must not claim that the old document remains formally valid.

### Loss, theft, damage and found document

The owner does not have a settled practice for these branches; use official rules:

- loss must be notified to the Head of UdSC within three days;
- a new TZTC is issued in place of the lost one;
- if the old document is later found after a new one was issued, return it immediately;
- exchange is mandatory when damage makes the document difficult to use or identity difficult to establish;
- loss notification may be a free-form letter, while issue/replacement uses the official TZTC form;
- case number plus given name, family name, date of birth and citizenship are sufficient identifiers when the old document number or scan is unavailable;
- do not invent a mandatory police report unless an official source or the facts of theft require it.

### Errors

- Treat every material data error as requiring immediate action.
- Distinguish a printing error on the TZTC from incorrect data in the underlying case record.
- A simple printing error leads to a correction request and replacement.
- An underlying-record error requires a free-form request to correct the case data, supported preferably by a passport or other identity evidence, followed by replacement.
- There is no separate verified official “error correction” form.
- Never silently merge correction with loss or expiry.

### Travel

TZTC is not a travel document. A person in the procedure must not be told that TZTC authorizes travel across the border.

### Official sources

- Form, example and submission rules: https://www.gov.pl/web/udsc/wniosek-o-wymiane-tymczasowego-zaswiadczenia-tozsamosci-cudzoziemca
- Current processing notice: https://www.gov.pl/web/udsc/informacja-o-czasie-rozpatrywania-wnioskow-o-wydanie-lub-wymiane-tztc-karty-pobytu-oraz-genewskiego-dokumentu-podrozy
- Statutory rules: arts. 55–60 of the Act on granting protection to foreigners in the territory of Poland.

## 7. Current block: incoming letter, decision, summons or notice

### Entry statement

Typical statement: “Мне пришло обычное письмо. Что это?”

### Upload requirements

- Ask for every page of the letter.
- Ask for the envelope as well; it is strongly preferred.
- Determine the date of receipt from the envelope or document evidence where possible.
- If that is not possible, ask the person for the date.
- Do not make the person reconstruct who collected it, exactly where it was collected or the detailed collection method when that does not change the action.

### Priority document types

The system must identify at least:

- negative UdSC protection decision;
- negative decision of Rada do Spraw Uchodźców;
- return/deportation decision;
- interview summons;
- detention-extension decision/order;
- umorzenie / discontinuance;
- transfer/handover decision;
- wezwanie do uzupełnienia braków;
- routine social-assistance correspondence;
- TZTC correspondence, including a missing-photo request or UdSC response.

### Urgency

Always urgent:

- negative protection decision;
- negative Rada decision;
- return/deportation decision;
- detention extension;
- umorzenie;
- transfer decision;
- formal-defect request with a deadline.

Show the exact last day, not only “N days remaining”.

Create reminders at seven days and three days before the deadline, with additional immediate escalation when the remaining time is shorter.

### Universal cabinet and human-review rule

Every uploaded letter and its analysis must be visible in the protected cabinet.

For negative decisions, return/deportation, detention extension, umorzenie and other high-risk procedural documents:

1. recognize the document;
2. extract decision date, service date, authority, case number and deadline;
3. prepare the appropriate procedural draft under the hood;
4. create the cabinet task and deadline;
5. show the person only a calm acknowledgement such as “Документы приняты. Специалист проверит их и свяжется с вами”;
6. if the profile has an assigned lawyer, route the letter, extracted facts and draft to that lawyer;
7. otherwise route them to the general administrator queue;
8. never submit the procedural document automatically without human approval;
9. keep every step visible and auditable in the cabinet.

### Delivery and closure rule

For a response prepared by AzylGo:

- preparation is not completion;
- “sent” is not the same as “delivered”;
- preserve posting/submission proof;
- record delivery/acceptance by the authority;
- when the authority is expected to respond, keep the matter in a waiting state after delivery and attach the next incoming response to the same chronology.

## 8. Exact unresolved questions in the incoming-letter block

These are the only questions to ask before closing this block:

1. Does the person ever see the procedural draft after human approval, or is it visible only to the lawyer/general administrator?
2. Who may mark a draft “ready for signature/sending”: only a lawyer, or also the general administrator?
3. For an interview summons, does AzylGo only route it and create reminders, or also create a structured interview-preparation task and offer lawyer/psychologist support?
4. For wezwanie do uzupełnienia braków, does AzylGo prepare the response under the hood and route it through the same lawyer/general-admin rule?
5. When the deadline has already passed, should AzylGo automatically prepare a draft request to restore the deadline/explanation and assign maximum urgency?
6. When only an awizo is available, should the first task always be immediate postal pickup, followed by automatic analysis after the letter is uploaded?

Ask all six together. Do not re-open already resolved questions.

## 9. Next thematic blocks after incoming letters

Recommended order:

1. work eligibility/certificate after six months;
2. school supplies and textbooks;
3. additional interview and witness request;
4. EURODAC access/correction;
5. broader negative-decision, Rada and WSA operational workflow;
6. return, detention, release and deportation workflow;
7. health, vulnerability, crisis and housing workflows.

For every block, produce:

- entry statements in the person’s own language;
- decision tree;
- data/fact model;
- official forms and sources;
- document drafts;
- tasks, deadlines and reminders;
- human-review/handoff rules;
- closure states;
- acceptance tests.

## 10. Resume instruction for a new conversation

Use this instruction verbatim or provide this file:

“Continue AzylGo product discovery from docs/product-discovery/AZYLGO_DISCOVERY_CHECKPOINT_RU.md. Do not repeat the money, address or TZTC interviews. The current block is incoming letters. Ask the six unresolved questions from section 8 in one batch. After the answers, close the block unless a genuine contradiction remains, then continue with work eligibility after six months. Verify official rules and forms independently. Do not modify production code until the owner explicitly switches from discovery to implementation.”

## 11. Implementation boundary

This checkpoint does not authorize or implement production changes.

When implementation begins:

- preserve the existing Life → Law system;
- add orchestration for multi-procedure life events instead of duplicating forms;
- implement human review and the assigned-lawyer/general-admin routing as a shared cabinet service;
- never expose draft legal submissions as final before review;
- keep source provenance and review dates;
- add acceptance tests for urgency, routing, reminders, delivery proof and closure;
- do not alter the public landing page or unrelated subdomains.

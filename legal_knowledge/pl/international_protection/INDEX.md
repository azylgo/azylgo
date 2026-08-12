# International protection — verified forms registry (Poland)

Status: verified source base used by the account-scoped Life → Law workflows.
Last legal-source verification: 2026-08-11.
Implementation boundary: 10 procedures in this registry; later items remain in the verification queue.

## Rules

- Prefer official UdSC / gov.pl / ELI sources.
- If an authority publishes an official form, AzylGo must preserve and fill that form rather than recreate its layout.
- A procedure is marked `OFFICIAL_FORM` only after the authority's current page explicitly links a form.
- `FREE_FORM` means an official source confirms a written request/application but no dedicated form has yet been verified.
- Every implementation later needs source URL, verification date, required attachments, submission channel, recipient, and field-level filling rules.

## Verified registry — first collection pass

| ID | Procedure | Form status | Verified requirements / notes | Official source |
|---|---|---|---|---|
| IP-SOC-001 | Świadczenie pieniężne na pokrycie we własnym zakresie kosztów pobytu | OFFICIAL_FORM + required statement | UdSC requires: copy of TZTC; completed and signed official application; signed statement confirming review of social-assistance information. Submission: DPS, ul. Taborowa 33, 02-699 Warszawa; in person at Taborowa 16; or at an UdSC reception centre. | https://www.gov.pl/web/udsc/kto-i-kiedy-moze-uzyskac-pomoc |
| IP-DOC-001 | Wydanie / wymiana TZTC | OFFICIAL_FORM | Official DOC form and official completed-example PDF are published. Required: correct completed form + one current photo taken no earlier than 6 months before filing. Postal/in-person filing at Biuro Obsługi Klienta, ul. Taborowa 33, 02-699 Warszawa. Completed TZTC is sent by post to address in application; no personal pickup. | https://www.gov.pl/web/udsc/wniosek-o-wymiane-tymczasowego-zaswiadczenia-tozsamosci-cudzoziemca |
| IP-EDU-001 | Wyprawka szkolna | OFFICIAL_FORM | Official DOCX. Requires current school certificate for current school year + completed official form. Submission: reception centre, Taborowa 16, post to DPS Taborowa 33, or ePUAP /UDSC/SkrytkaESP. | https://www.gov.pl/web/udsc/edukacja |
| IP-EDU-002 | Podręczniki szkolne | OFFICIAL_FORM | Official DOCX. Requires current school certificate + list of textbooks from school + completed official form. Same submission channels as above. | https://www.gov.pl/web/udsc/edukacja |
| IP-WORK-001 | Zaświadczenie uprawniające do pracy po 6 miesiącach | FREE_FORM / form not yet verified | UdSC confirms applicant may submit a request to Head of UdSC if international-protection case has not been completed within 6 months. Certificate together with TZTC permits work. A certificate loses validity when a subsequent protection procedure is opened. Dedicated official form not yet verified in this registry. | https://www.gov.pl/web/udsc/postepowanie-w-sprawie-o-udzieleniu-ochrony-miedzynarodowej |
| IP-PROC-001 | Informacja o zmianie adresu | FREE_FORM / form not yet verified | UdSC explicitly requires applicant to inform it whenever address changes. If not, prior address is treated as current and correspondence sent there may be treated as delivered. New information/evidence/requests can be sent by post to Taborowa 33, by kontaktdpu@udsc.gov.pl, or personally to the Department. Dedicated form not yet verified. | https://www.gov.pl/web/udsc/informacja-o-przesluchaniu |
| IP-PROC-002 | Wniosek o dodatkowe przesłuchanie | FREE_FORM / form not yet verified | UdSC explicitly confirms possibility of requesting an additional interview after new important circumstances/evidence arise. Dedicated official form not yet verified. | https://www.gov.pl/web/udsc/informacja-o-przesluchaniu |
| IP-PROC-003 | Wniosek o przesłuchanie świadka | FREE_FORM / form not yet verified | Written request may ask for a witness to be interviewed; source requires witness name, surname, residence address and what the witness is to confirm. Dedicated official form not yet verified. | https://www.gov.pl/web/udsc/informacja-o-przesluchaniu |
| IP-DATA-001 | Wniosek o informację o danych EURODAC | FREE_FORM / form not yet verified | UdSC confirms right to request information on applicant's data recorded in EURODAC. Address: Head of UdSC, ul. Taborowa 33, 02-699 Warszawa. Identity/data verification may require fingerprints at competent Border Guard unit. | https://www.gov.pl/web/udsc/prawa-i-obowiazki--wnioskodawca |
| IP-DATA-002 | Wniosek o poprawienie lub usunięcie danych EURODAC | FREE_FORM / form not yet verified | UdSC confirms request for correction/deletion if data are incorrect or should not be stored. Same address and fingerprint verification mechanism. | https://www.gov.pl/web/udsc/prawa-i-obowiazki--wnioskodawca |

## Original authority files to archive

Priority downloads:
1. Official TZTC DOC.
2. Official completed TZTC example PDF.
3. Official `Wniosek o wyprawkę` DOCX.
4. Official `Wniosek o podręczniki szkolne` DOCX.
5. Official social-assistance cash-benefit application linked by UdSC.
6. Official required social-assistance statement linked by UdSC.

Binary originals must be stored unchanged with provenance (source URL, retrieval date, checksum). This registry must not claim an original is archived until the binary has actually been fetched and committed.

## Next verification queue

- zaległe / interrupted cash benefit;
- subsequent international-protection application and renewed social assistance;
- newborn: inclusion in proceeding, social assistance, layette/additional birth support;
- access to case file and copies;
- representative / power of attorney;
- correction/supplementation of interview record;
- special procedural guarantees / vulnerability requests;
- medical and psychological access outside reception centres;
- remaining education/social-assistance forms listed by UdSC.

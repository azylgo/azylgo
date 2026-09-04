# Document auto-assembly implementation brief

- **User and context:** an applicant has uploaded phone photos or PDFs and now sees the isolated, private dossier pages in Document Studio.
- **Job:** understand which pages probably belong to the same document, correct the proposed order or boundaries, and confirm every page without rebuilding the bundle by hand.
- **Primary action:** review the proposed document groups and confirm the documents.
- **Safety and uncertainty:** automated grouping is always a suggestion, never a verified fact. Every active page must remain visible and must be assigned exactly once before confirmation. A private-AI outage must not block manual grouping.
- **Information before action:** page previews, proposed boundaries, editable document titles, page order, and a plain statement that originals stay unchanged and nothing is shared or submitted.
- **Trust boundary:** only bounded OCR text is sent through the authenticated private-AI service binding. Source images and PDFs stay in protected storage; grouping output is encrypted at rest. The applicant explicitly accepts or changes the result.
- **Pattern:** extend the existing Document Studio with grouped document sections, boundary controls, page reorder/rotate controls, and one atomic confirmation action.
- **States:** essential page processing, private suggestion processing, suggestion ready, partial/manual fallback, conflict, saving, and confirmed.
- **Mobile and accessibility:** two page columns remain usable at 360 px; group titles and boundary controls are full-width; native buttons and inputs have visible focus; asynchronous suggestion status is announced without moving focus.
- **Localization:** all copy uses the cabinet catalog in all 13 supported locales with English as runtime fallback. No AI-produced title is used as interface copy outside the authenticated dossier.

# Document studio implementation brief

- **User and context:** an applicant has just uploaded one or more photos or PDFs, often from a phone and on a weak connection.
- **Job:** wait for protected processing, inspect the real rendered pages, correct orientation and order, then create and confirm one dossier document.
- **Primary next action:** create the document only after every uploaded source has finished processing and every page is ready.
- **Risk:** a missing page, stale page version or failed transform can corrupt the evidence order; uploading or generating a PDF must never imply external submission or sharing.
- **Information before action:** actual page previews, page number/order, processing state, blocking failure and whether all page versions are ready.
- **Pattern:** reuse the existing applicant workspace header, state components, neutral page cards and one route-blue action bar.
- **Mobile and access:** two compact preview columns at 360 px, 44 px controls, explicit accessible labels, logical DOM order, keyboard buttons and no drag-only interaction.
- **Localization:** no language literals in JSX; existing cabinet catalog keys provide all labels and English remains the runtime fallback.
- **States:** initial and background processing, partial pages, ready, integrity/storage failure, blocked processing and successful creation with a resumable draft if confirmation is interrupted.


# v1.17 landing page implementation brief

## Screen

- **Route:** `/`
- **Surface:** public landing page
- **Entry point:** direct visit, search result or link from a helper
- **Return destination:** account creation or sign-in

## User and context

- **Primary user:** a person seeking or having sought international protection in Poland; this includes a person waiting for a decision, after a refusal, in detention or unsure what to do.
- **Secondary user:** a relative, volunteer, lawyer or organization worker helping the case owner.
- **Likely context:** 360 px mobile screen, non-native Polish, low digital confidence, stress or a shared device.

## Job

- The person must understand within about ten seconds that AzylGo is relevant to their situation and what practical help it gives.
- The one primary action is account creation.
- The secondary path is sign-in for a person who already has an account.
- The public landing explains the product but contains no Navigator,
  questionnaire, upload, recording or case action.

## Risk and certainty

- No individual legal conclusion, deadline calculation or outcome promise appears on the landing page.
- Product examples are explicitly fictional and show only supported capabilities.
- The page makes independence from public authorities explicit.
- All product work starts only after registration or sign-in.
- The page clearly states that AzylGo is for people already in Poland and does
  not organize entry, transport, border crossing or help at the border.

## Required structure

1. Audience and plain product promise.
2. Registration as the only primary action and sign-in as the secondary action.
3. Realistic, clearly labelled example of the authenticated product.
4. Concrete help: explain a letter, show a date, organize a case, work with a chosen lawyer/helper.
5. How the product works after account creation.
6. One-place case model.
7. Audience situations and the in-Poland scope boundary.
8. Independence, privacy and human-review boundaries.
9. Dedicated section for lawyers, representatives, foundations and organizations.
10. Final registration and sign-in actions.

## Pattern and tokens

- Warm public canvas, ink text, route-blue primary action.
- Safe mint only for protected/confirmed-safe meaning.
- Amber only for an example date that requires attention.
- Product UI and route structure instead of generic AI illustration.
- Borders before shadows; no glass, generic gradient, trauma imagery or government styling.

## States and interaction

- Static content has ready state only.
- Product examples are static and cannot be mistaken for controls.
- The language selector uses native `details`/`summary`, a readable language name and secondary flag/code cue.
- No automatic carousel or motion-dependent meaning.

## Mobile, localization and accessibility

- At 360 px the hero is one column, the CTA is full width and all examples stack in reading order.
- Controls are at least 44 px high and long text can wrap.
- CSS uses logical properties where direction can change.
- Heading order and landmarks remain semantic.
- The page remains understandable without icons or color.
- Reduced motion removes non-essential transitions.

## Validation

- Check the route at 360 px and desktop width.
- Complete keyboard traversal, including the language selector and all links.
- Check 200% text zoom, long text wrapping and no horizontal scroll.
- Run the existing focused build/test gate once after the local milestone is complete.

## Decision

This is the corrected account-first landing-page redesign. It changes the public
story and protects Navigator behind authentication without changing document
processing, sharing permissions, the D1 schema or production data.

# Auth + locale R1 implementation brief

## User and context

The primary user is a person creating or returning to their own AzylGo account, often on a mobile or shared device and often in a non-native language. Public information remains available without an account, but case work has no guest path.

## Job and primary action

- Resolve one supported interface language before credentials are collected.
- Create an account with e-mail, password and repeated password only.
- Require ownership verification of the e-mail before protected work opens.
- Let a returning user sign in or recover a forgotten password without revealing whether an account exists.

The primary action is specific to the current screen: choose language, create account, verify e-mail, sign in, request a reset link or set a new password.

## Safety and trust boundaries

- No name, role, case fact or legal data is collected in auth.
- Better Auth receives a server-generated internal `acct_<random>` name; it is not profile identity.
- Sign-up does not create a session. Protected routes require a verified e-mail.
- Verification lasts 24 hours; password-reset links last 30 minutes and reset revokes existing sessions.
- Sign-up, verification resend and password-reset request use non-enumerating outcomes.
- UI never displays raw API bodies, HTML/proxy errors or tokens. Credentials remain in the form after recoverable failure.
- Verification/reset mail contains only the auth action and AzylGo identity, with no case information.

## Locale contract

The auth slice supports exactly `pl`, `en`, `uk`, `ru`, `be`, `fr`, `ar`, `fa-AF`, `fa-IR`, `ps`, `ur`, `so`, `am`. Arabic, Dari, Persian, Pashto and Urdu are RTL. Labels use native name plus English, without flags.

Resolution priority in this slice:

1. valid explicit/saved choice;
2. first supported `navigator.languages` / browser preference;
3. English plus a blocking language picker when no preference is supported.

Changing language preserves entered auth fields, return destination and current screen. A signed HttpOnly preference cookie is written by the auth-owned locale endpoint. Existing v1.18 locale exports remain available so current onboarding/data code does not break while its separate R1 migration is implemented.

## Screen patterns and states

Reuse the existing transactional auth shell, fields, notice, button and selection-card patterns. No global style change is part of this slice.

Required states:

- language: resolving, supported, unsupported/choice required, save failure with query fallback;
- registration: initial, validation error, submitting, verification pending, system/rate-limit error;
- sign-in: initial, validation error, submitting, invalid credentials, unverified e-mail, system/rate-limit error;
- verification: pending/resend, verified/continuing, invalid or expired;
- reset: request, generic sent confirmation, invalid/expired token, password validation, completed;
- authenticated continuation: initialize the R1 intake draft through the authenticated intake endpoint, then use the safe return path; never create legacy onboarding.

## Mobile, keyboard and localization

- One column at 360 px through existing auth responsive rules.
- Native inputs, links, buttons, fieldsets and radios; no pointer-only interaction.
- Errors receive focus; async status uses persistent text.
- Long labels wrap; no fixed-height translated content.
- `lang` and `dir` follow the selected locale on the auth root.
- Language selection works before auth and never depends on a flag or color.

## Validation

- Locale normalization, device preference order, unsupported fallback and Dari/Persian separation.
- Exact 13-pack key parity and RTL metadata.
- Registration source contains no identity/role controls and sends an internal account name.
- Verification/reset configuration and safe non-JSON error fallback.
- Safe return destinations on every new auth route.
- Focused auth/locale tests plus repository type/build checks when the local Node runtime is available.

## Known integration boundary

Current v1.18 onboarding persistence accepts seven legacy locales and combines Dari/Persian. This slice keeps those exports/API mappings intact. Full 13-locale persistence and rendering after `/konto` requires the separately owned onboarding/schema migration; the signed auth preference remains the source for the new R1 surfaces.

## Release blockers outside this slice

- No approved Privacy/Terms route, URL or legal copy exists in the repository. Registration therefore shows only a neutral storage notice and must not invent a policy, link or consent checkbox; approved notice and links are required before release.
- The root layout still hard-codes Polish `html[lang/dir]`, and legacy public/portal surfaces do not yet consume all 13 locale packs. The auth root and client document are correct, but server-root and end-to-end locale continuity require the separately owned site/onboarding locale migration.
- Production needs Brevo sender secrets, per-contact pixel consent enabled with an unknown-contact default of No, anonymous transactional tracking, explicit minimal custom transactional log/preview retention, a verified delivery domain (SPF/DKIM/DMARC), the agreed DPA/EU processing configuration and an operational mail-health gate.
- All non-Polish/English user-facing and e-mail copy requires human language review before production.

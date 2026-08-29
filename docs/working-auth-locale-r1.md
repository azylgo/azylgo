# Auth + locale R1 implementation brief

## User and context

The primary user is a person creating or returning to their own AzylGo account, often on a mobile or shared device and often in a non-native language. Public information remains available without an account, but case work has no guest path.

## Job and primary action

- Resolve one supported interface language before credentials are collected.
- Create an account with e-mail, password and repeated password only.
- Offer Google as the sole social provider only when the server sees its complete client-ID/secret pair; otherwise show no inactive or misleading provider control.
- Require ownership verification of the e-mail before protected work opens.
- Let a returning user sign in or recover a forgotten password without revealing whether an account exists.

The public primary action is registration (`/rejestracja`), with Polish copy exactly `Zarejestruj się` and a natural equivalent in every supported locale. Direct registration and all new-user OAuth/verification handoffs continue to `/onboarding`; returning completed users continue through `/konto`.

## Safety and trust boundaries

- No name, role, case fact or legal data is collected in auth.
- Better Auth receives a server-generated internal `acct_<random>` name; it is not profile identity.
- Sign-up does not create a session. Protected routes require a verified e-mail.
- Verification lasts 24 hours; password-reset links last 30 minutes and reset revokes existing sessions.
- Sign-up, verification resend and password-reset request use non-enumerating outcomes.
- UI never displays raw API bodies, HTML/proxy errors or tokens. Credentials remain in the form after recoverable failure.
- Verification/reset mail contains only the auth action and AzylGo identity, with no case information.
- Return destinations are same-origin paths. Query strings and fragments are removed before verification/OAuth handoff so private state is not reflected into URLs.
- The client receives only Google availability. OAuth secrets remain server-side, and an incomplete Google credential pair disables the provider fail-closed.
- The pending screen may display the entered address in page content, inside `bdi`; it never places the address in a URL.

## Locale contract

The auth slice supports exactly `pl`, `en`, `uk`, `ru`, `be`, `fr`, `ar`, `fa-AF`, `fa-IR`, `ps`, `ur`, `so`, `am`. Arabic, Dari, Persian, Pashto and Urdu are RTL. Labels use native name plus English, without flags.

Resolution priority in this slice:

1. valid explicit/saved choice;
2. first supported `navigator.languages` / browser preference;
3. English plus a blocking language picker when no preference is supported.

Changing language preserves entered auth fields, return destination and current screen. A signed HttpOnly preference cookie is written by the auth-owned locale endpoint. Existing v1.18 locale exports remain available so current onboarding/data code does not break while its separate R1 migration is implemented.

## Screen patterns and states

Reuse the existing transactional auth shell, fields, notice and button patterns. New styles remain scoped to auth controls and use existing color/type tokens.

Required states:

- language: resolving, supported, unsupported/choice required, save failure with query fallback;
- registration: initial, available social providers, e-mail validation error, submitting, verification pending, system/rate-limit/OAuth error;
- sign-in: initial, available social providers, validation error, submitting, invalid credentials, unverified e-mail, system/rate-limit/OAuth error;
- verification pending: clear `check e-mail` hierarchy, entered address, Spam/Junk guidance, resend status/action and change-address action; no provider-specific inbox button;
- unverified account deletion: collapsed neutral disclosure first, destructive confirmation only after the user opens it;
- verification callback: verified sessions redirect on the server; an invalid, expired or already-used link receives a localized recovery state;
- reset: request, generic sent confirmation, invalid/expired token, password validation, completed;
- authenticated continuation: new/incomplete self accounts enter `/onboarding`; completed accounts enter `/konto` and route guards remain the final authority.

## Mobile, keyboard and localization

- One column at 360 px through existing auth responsive rules.
- Native inputs, links, buttons, fieldsets and radios; no pointer-only interaction.
- Every current/new/repeated password field keeps a password-manager-compatible name and autocomplete token, with a 44 px keyboard-operable reveal control, `aria-controls`, and dynamic localized accessible text without conflicting pressed-state semantics.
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
- Query/fragment stripping and external/open-redirect rejection for auth return destinations.
- Fail-closed Google availability, exact Better Auth social-flow fields, Google authorization-host validation and absence of Apple controls.
- No Gmail link in the pending state; password names/autocomplete/toggles and 360 px scoped styles are source-checked.
- Focused auth/locale tests plus repository type/build checks when the local Node runtime is available.

## Runtime and release boundary

- This slice does not change the transactional e-mail transport or Cloudflare configuration.
- Google is the sole social provider. The complete `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET` pair is required for production.
- Apple UI and callback registration are unsupported. `APPLE_CLIENT_ID` and
  `APPLE_CLIENT_SECRET` are forbidden production Worker secret names and block
  promotion before any secret mutation.
- The production Google OAuth console must allow the Better Auth callback on
  the canonical HTTPS origin before its complete secret pair is enabled.
- The only registered production callback is
  `https://azylgo.pl/api/auth/callback/google`; it must use S256 PKCE and create
  exactly one OAuth state, which release cleanup must delete.
- Do not register an Apple callback, `app.azylgo.pl` or `www.azylgo.pl`.
- Non-Polish/English copy is complete enough to avoid an English failure-state fallback, but remains subject to the release language-review gate.

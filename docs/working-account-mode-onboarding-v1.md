# Account mode after e-mail verification — v1 screen brief

Status: implementation brief for the canonical `/onboarding` entry. This step
precedes the existing situational Intake R1 and is shown only while the verified
account has no role.

## Screen, user, and job

- **Route / surface:** `/onboarding`, authenticated account setup.
- **Entry:** successful e-mail verification or a verified sign-in returning to
  `/onboarding`.
- **User:** a person on a personal or shared phone, possibly under stress and
  reading in any of the 13 supported locales.
- **Job:** state whether the account is for the user's own situation or for
  helping somebody else. This is the one primary decision on the screen.
- **Exit:** an own-case choice continues on `/onboarding` into situational
  Intake R1. A lawyer, authorised representative, or other helper continues to
  `/konto`.

## Risk, privacy, and product boundary

- The screen records a self-declared account mode; it does not verify a
  professional status or legal authority.
- Choosing a helping mode never finds, connects, displays, or grants access to
  another person's case. A separate invitation or authorisation is required.
- No case identity, personal data, document, deadline, or access token is
  collected or placed in the URL.
- Guests go to sign-in and unverified accounts cannot reach the step. Server
  rendering checks the empty-role gate; the mutation also requires a verified,
  same-origin session. Empty roles never imply a self account: Intake R1 may
  initialize or read storage only after the account has exactly one `applicant`
  role with `self` mode. Direct API calls before that choice fail closed without
  creating intake tables or drafts.

## Structure and interaction

- Eyebrow and `h1` explain the account setup decision before controls.
- A native `fieldset` and `legend` offer “my own situation” and “I help another
  person”. Choosing help reveals a second native fieldset for lawyer,
  authorised representative, or other helper.
- The access boundary appears before one dominant “save and continue” action.
- Exact persistence mapping is: own → `applicant/not_applicable`; lawyer →
  `lawyer/lawyer`; authorised representative → `helper/representative`; other
  helper → `helper/helper`.
- Native radios provide keyboard and screen-reader behaviour. Validation moves
  keyboard focus to the first unanswered group; a system or conflict error is
  persistent and receives focus. Saving disables all controls, is announced,
  and a synchronous guard prevents duplicate submission.

## States and recovery

- **Ready / incomplete:** no option is preselected and no error is shown before
  submit.
- **Saving / navigating:** selected values remain visible, controls are locked,
  and localized progress text is announced.
- **Validation:** the current selection is preserved and the missing group is
  identified in localized text.
- **System/offline failure:** the selection remains in the form. The message
  states that AzylGo could not confirm the save and that repeating the same
  choice is safe.
- **Conflict:** if another tab selected a different mode, the user is told to
  reload the authoritative account state.
- **Success:** the server confirms the role before same-origin navigation. The
  account-mode choice alone never creates access to another case.

## Mobile, localization, and validation

- At 360 px, groups and actions form one column, long labels wrap, and every
  interactive target is at least 44 px. No fixed content height or horizontal
  scrolling is introduced.
- All 13 supported locale packs have exact key parity. The component inherits
  and repeats locale `lang`/`dir`; styles use logical properties, so RTL and
  long text preserve reading order.
- Focus, selected state, errors, and disabled state remain understandable
  without colour. Reduced-motion preferences remove non-essential transitions.
- Focused checks cover the two server gates, the direct Intake GET/PUT/POST
  boundary, no pre-choice storage initialization, exact four-way mapping,
  same-origin mutation, locale parity, native semantics, duplicate-submit lock,
  360 px/RTL CSS, and the existing ban on registration role controls.

For this historical onboarding slice, this was the smallest complete solution
because it reused the existing role configuration endpoint and Intake R1
instead of creating another registration flow, role store, or access-grant
mechanism. Authentication, OAuth, confirmation mail, deployment and the full
production acceptance boundary are defined by [the integrated v1 release
contract](releases/v1.md), not by this screen brief.

# Stable account home R2

## Decision

The self-service account now opens on a stable account home. Intake is resumable and no longer gates access to document storage.

There is no data migration and no placeholder person record. The existing Intake R1 draft is already owned by `account_id`; the document case is owned by the same account and intake draft.

## Server rules

- A verified account can create and store document uploads at any intake stage.
- Sending a package for checking still requires Intake R1 status `documents`.
- The server derives `accountId` and `intakeId`; clients cannot supply either identifier.
- Detention session protection remains active for the whole workspace after detention is saved.
- No case stage is inferred from uploaded files. The home displays an explicit unknown state until a later trusted workflow provides one.

## UX

- Home is the default view after sign-in.
- One primary action adapts to the next useful task.
- Documents are available immediately.
- Situation intake can be left and resumed.
- Uploaded files remain visible when submission is locked.
- All 13 account locales have explicit release-candidate copy.

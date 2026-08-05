# AzylGo AI design system

This directory is the operating design system used by ChatGPT/Codex when changing AzylGo. It translates the brand kit into decisions that can be applied to code, copy and interaction behavior.

It is deliberately specific to this product. Do not generalize it into a reusable agency template and do not create competing design guides elsewhere in the repository.

## Required reading order

For any interface task, start with:

1. [`/AI_DESIGN.md`](../../AI_DESIGN.md) — non-negotiable product and design rules.
2. [`brand-foundations.md`](./brand-foundations.md) — purpose, personality and prohibited directions.
3. The files relevant to the task from the map below.
4. The existing route, localized content, CSS and reusable components.

For a new screen or a substantial redesign, also complete [`screen-brief-template.md`](./screen-brief-template.md) in working notes before implementation and review the result with [`workflow-and-checklists.md`](./workflow-and-checklists.md).

## Document map

| File | Use it for |
| --- | --- |
| `design-tokens.md` | Colors, typography, spacing, radii, elevation, layout and motion values. |
| `ui-rules.md` | Page hierarchy, responsive behavior, navigation, forms and interaction rules. |
| `components-and-patterns.md` | Buttons, fields, cards, alerts, progress, deadlines, documents and collaboration patterns. |
| `product-surfaces.md` | Rules for the public site, guest Navigator, account, case workspace, lawyer/team collaboration and generated documents. |
| `content-localization-accessibility.md` | Plain language, legal uncertainty, multilingual behavior, directionality and accessibility. |
| `states-motion-and-feedback.md` | Loading, empty, error, blocked, success, notifications and animation. |
| `visual-direction.md` | Logo, icons, illustration, photography and visual anti-patterns. |
| `workflow-and-checklists.md` | The implementation workflow and definition-of-done checks. |
| `screen-brief-template.md` | A compact brief for a new or redesigned screen. |
| `decisions.md` | Durable design decisions and deliberate exceptions. |

## Product surfaces covered

The system applies to:

- the public information site and practical-help content;
- the stateless guest Navigator;
- registration, sign-in, profile and account settings;
- case creation and case tracking;
- document upload, preparation, review and export;
- interviews, deadlines, reminders and notifications;
- collaboration with a lawyer or authorized team member;
- generated letters, instructions and other printable outputs.

A public marketing screen may be more expressive than a procedural form, but it must still look and behave like the same product.

## Decision precedence

When rules conflict, use this order:

1. Legal, privacy and product requirements.
2. Immediate safety and prevention of irreversible harm.
3. Accessibility and understandable language.
4. This design system.
5. Existing implementation conventions.
6. Visual novelty.

The existing implementation is useful evidence, not a reason to preserve an inconsistency.

## Change policy

When a reusable rule changes:

- update the relevant document in this directory in the same branch;
- update `decisions.md` when the change is consequential or intentionally exceptional;
- update implementation tokens or components so documentation and code do not drift;
- avoid adding one-off values when a semantic token or component variant should exist.

When only one screen needs an exception, record why the normal rule would fail and keep the exception local.

## Product naming

Use **AzylGo** for the user-facing brand unless the owner explicitly changes it. Internal project or repository names do not replace the public brand in interface copy.

## Core test

A screen is successful when a stressed, non-expert user can answer:

> What is happening, what matters now, and what should I do next?

Visual polish is valuable only when it improves that answer.
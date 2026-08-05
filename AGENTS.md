# AzylGo repository instructions

This repository is maintained through direct collaboration between the product owner and ChatGPT/Codex. These instructions are operational, not a generic prompt pack.

## Required reading for interface work

Before changing UI, UX, product copy, localization, accessibility, visual styling or interaction behavior:

1. Read `AI_DESIGN.md`.
2. Read the relevant files under `docs/design/`.
3. Inspect the current route, nearby components, localized content, `app/globals.css` and all states affected by the change.
4. Use existing brand and product patterns unless the documented rules show that the current pattern is unsafe, inaccessible or unclear.

Do not repeat the design documentation back to the owner. Apply it.

## Product constraints

- AzylGo is an independent digital guide and workspace. It is not a public authority and does not guarantee a legal result.
- Safety, deadlines, privacy, factual accuracy and source freshness outrank conversion and visual polish.
- Explain uncertainty. Distinguish verified facts, user-provided facts, estimates and missing information.
- Show the source and update date for consequential legal or procedural information.
- Ask only for information needed for the current task. Do not put sensitive data in URLs, analytics, logs, demo content or decorative previews.
- Preserve dignity. Never use pity, trauma, fear or manipulative urgency as a design device.

## Implementation defaults

- Work mobile-first and verify the affected flow at 360 px.
- Use semantic tokens and existing components before inventing a new value or variant.
- Use logical CSS properties where direction can change.
- Make every interaction usable with keyboard and visible focus.
- Never communicate status by color alone.
- Define loading, empty, error, blocked and success behavior wherever the operation can reach those states.
- Support long translations, right-to-left direction, text zoom and weak connections.
- Do not add a dependency for a pattern that can be implemented clearly with the existing stack.
- Implement the smallest complete vertical slice. Avoid unrelated redesigns during a narrow feature change.

## Working method

For a new screen or substantial redesign, create a short implementation brief in the working notes or pull request:

- user and context;
- job to be completed;
- primary next action;
- deadline, uncertainty or safety risk;
- information that must be visible before acting;
- chosen component pattern;
- mobile, keyboard and localization behavior;
- required states and validation.

Then implement, review against `docs/design/workflow-and-checklists.md`, and update the design documentation in the same change when a reusable rule changes.

## Validation

Use the smallest relevant validation during implementation. Documentation-only changes do not require an application build. UI code changes require a focused check of the affected flow, keyboard focus, 360 px layout, long text, failure states and any sensitive-data boundary. Run broader repository checks once at a coherent checkpoint rather than repeatedly after every small edit.

## Source of truth

`AI_DESIGN.md` is the design entrypoint. Detailed rules live in `docs/design/`. Product and legal requirements take precedence, followed by safety and accessibility, these design rules, and then the existing implementation. When implementation and documentation diverge, resolve the divergence or record a deliberate exception; do not silently create a third rule.
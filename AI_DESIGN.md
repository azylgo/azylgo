# AzylGo AI design instructions

This is the entrypoint for ChatGPT/Codex when creating or modifying AzylGo interfaces, product copy or interaction behavior. Apply these rules to the actual repository; do not produce a generic design exercise.

## Required reading

Read in this order before substantial UI work:

1. `docs/design/brand-foundations.md`
2. `docs/design/design-tokens.md`
3. `docs/design/ui-rules.md`
4. `docs/design/components-and-patterns.md`
5. `docs/design/product-surfaces.md`
6. `docs/design/content-localization-accessibility.md`
7. `docs/design/states-motion-and-feedback.md`
8. `docs/design/visual-direction.md`
9. `docs/design/workflow-and-checklists.md`

Use `docs/design/screen-brief-template.md` for a new screen or substantial redesign. Check `docs/design/decisions.md` before changing a durable rule or trust boundary.

Also inspect the current route, localized content, reusable components and `app/globals.css`. The current implementation is evidence, not permission to repeat a documented inconsistency.

## Non-negotiable product promise

AzylGo helps a person understand what is happening, see risk, prepare the right information or document, connect a trusted lawyer or helper, and complete the next safe action. Cases, documents, deadlines and collaboration should feel understandable in one place.

The primary design KPI is:

> I know what matters now and what I should do next.

## Required workflow

Before writing code for a new screen or substantial redesign, identify:

- the user and context;
- the decision or task on this screen;
- the one primary next action;
- any deadline, uncertainty, permission, privacy or safety risk;
- the information that must be visible before the action;
- the existing component pattern to reuse;
- loading, empty, error, blocked and success behavior;
- mobile, keyboard, localization and focus behavior.

Then implement the smallest complete vertical slice that solves the task.

## Hard rules

- One dominant question or action per screen.
- Clarity, safety and dignity before visual novelty or conversion.
- Never imitate a Polish government portal or imply official authorization.
- Never promise a legal outcome or silently turn an estimate into a fact.
- Never encode status through color alone.
- Deadline red is reserved for a real urgent deadline, immediate risk, critical error or destructive consequence.
- Safe mint means protected, confirmed-safe or completed; it is not a generic CTA color.
- Explain why before asking for sensitive or unfamiliar data.
- Show source, freshness and confidence for consequential legal or procedural information.
- Use plain language and preserve human dignity.
- Design mobile-first, including a 360 px working width and weak connections.
- Support long translations, right-to-left scripts, keyboard use, visible focus and text zoom.
- Keep a readable language name or code in the language selector. A flag may be a secondary cue, never the only label.
- Make collaboration recipient, scope and permissions explicit before sharing.
- Do not expose sensitive information in URLs, analytics, logs, demos or notification previews.
- Do not use glassmorphism, generic AI gradients, decorative dashboards, excessive floating cards or trauma imagery.
- Generation, upload and save do not imply sending, sharing, review or official submission.

## Definition of done

A UI change is not complete until it:

- solves the stated task end to end;
- has an obvious next safe action;
- works without relying on color, icon, hover or animation;
- has visible focus and correct keyboard behavior;
- uses semantic tokens and existing patterns rather than arbitrary values;
- handles every realistic initial, loading, empty, partial, error, offline, blocked and success state;
- uses concise accessible labels, hints and recovery messages;
- preserves safe user work after recoverable failure;
- explains deadlines, uncertainty, sources, privacy and permissions where relevant;
- does not expose sensitive information unnecessarily;
- has been checked at 360 px, desktop width, 200% text zoom and with long localized strings;
- updates the design documentation and decision log when a durable rule changed.

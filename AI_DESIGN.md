# AzylGo AI Design Instructions

This file is the entrypoint for any AI agent creating or modifying AzylGo interfaces.

Read these files before proposing UI:

1. `docs/design/brand-foundations.md`
2. `docs/design/design-tokens.md`
3. `docs/design/ui-rules.md`
4. `docs/design/components-and-patterns.md`
5. `docs/design/content-localization-accessibility.md`

## Non-negotiable product promise

AzylGo helps a person understand a procedure, see risk and complete the next safe action. The interface must reduce confusion rather than merely look polished.

The primary brand KPI is:

> I know what I need to do now.

## Required workflow for AI-generated UI

Before writing code, state:

- the user and context;
- the decision or task on this screen;
- the primary next action;
- any deadline, uncertainty or safety risk;
- the information that must be visible before the action;
- the relevant component pattern;
- mobile and keyboard behavior.

Then create the smallest interface that solves that task.

## Hard rules

- One dominant question or action per screen.
- Clarity before visual novelty.
- Never imitate a Polish government portal or imply official authorization.
- Never promise a legal outcome.
- Never encode status through color alone.
- Red is reserved for a real urgent deadline or critical error.
- Explain before asking for data.
- Show sources and update dates for legal information.
- Use plain language and preserve human dignity.
- Design mobile-first, including 360 px width and weak connections.
- Support long translations, right-to-left scripts and text zoom.
- Do not use flags as language selectors.
- Do not use glassmorphism, decorative dashboards, excessive gradients or floating cards.
- Do not use trauma imagery as decoration.

## Definition of done

A UI change is not complete until it:

- has an obvious next action;
- works without relying on color;
- has visible focus states;
- uses semantic tokens rather than arbitrary values;
- handles loading, empty, error, blocked and success states;
- has concise accessible labels and error messages;
- does not expose sensitive information unnecessarily;
- has been checked at 360 px and with long localized strings.

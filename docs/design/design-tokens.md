# Design tokens

Use semantic tokens rather than isolated visual values. Names describe meaning, not appearance. Implementation may expose them as CSS custom properties, theme values or component props.

The current palette in `app/globals.css` is the starting point. When a touched component uses an arbitrary near-duplicate value, move it toward these tokens instead of adding another shade.

## Color

### Brand primitives

| Token | Value | Role |
| --- | --- | --- |
| `ink` | `#0B1F33` | Primary text, high-trust emphasis and dark surfaces. |
| `route-blue` | `#176BFF` | Primary action, links, current step and route/progress metaphor. |
| `safe-mint` | `#21D6A3` | Confirmed safe/protected state, completion accent and privacy reassurance. |
| `human-paper` | `#F5F2EA` | Warm public-site background. |
| `deadline-red` | `#D92D20` | Immediate danger, critical error or genuinely urgent deadline only. |
| `warning-amber` | `#FFB21A` | Important caution that is not yet critical. |
| `white` | `#FFFFFF` | Primary surface and text on dark/action backgrounds. |
| `dark-two` | `#17324D` | Secondary dark surface. |

### Semantic surfaces

| Token | Suggested value | Use |
| --- | --- | --- |
| `canvas-public` | `#F5F2EA` | Marketing and explanatory pages. |
| `canvas-workspace` | `#E9EEF2` | Navigator, case and authenticated workspace background. |
| `surface` | `#FFFFFF` | Cards, forms, dialogs and primary content. |
| `surface-subtle` | `#F4F7F9` | Grouped secondary content. |
| `surface-selected` | `#EDF4FF` | Selected or focused blue state with a visible border. |
| `surface-success` | mint at 10–15% tint | Confirmed completion or privacy reassurance. |
| `surface-warning` | amber at 10–15% tint | Important caution. |
| `surface-critical` | red at 7–12% tint | Urgent deadline, critical error or immediate safety risk. |
| `border` | `#D9E1E7` | Default separation. |
| `border-control` | `#BDCBD5` | Form fields and controls. |
| `text-primary` | `#0B1F33` | Main copy. |
| `text-secondary` | approximately `#496278` | Supporting copy. |
| `text-muted` | approximately `#6F8495` | Metadata only; never essential information. |
| `link` | `#176BFF` | Interactive text and source links. |

### Color rules

- Route blue is the default action color. One screen should normally have one dominant blue action.
- Safe mint means protected, verified-safe or complete. It does not mean “click here.”
- Deadline red is never decorative. Use it only when delay or failure can cause material harm, for a critical validation failure, or for an irreversible destructive action.
- Warning amber means attention, not panic.
- Every status must include a label, icon, heading or explanatory text. Color alone is never sufficient.
- Body text must meet WCAG AA contrast. Small muted text is not allowed when it carries a deadline, requirement, source or error.
- Do not put route-blue body text on safe-mint or other combinations without checking contrast.
- Avoid translucent text and low-contrast borders on consequential surfaces.

## Typography

### Font stack

Use:

```css
font-family: Inter, "Noto Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
```

`Noto Sans` is the fallback for broad script coverage. Do not depend on a decorative typeface for understanding.

### Type roles

| Role | Desktop guidance | Mobile guidance | Notes |
| --- | --- | --- | --- |
| Marketing display | `52–92px`, `0.96–1.02` line-height | `44–66px` | Public landing pages only; keep the line count short. |
| Product page title | `40–66px`, `1.02` | `36–48px` | One task-oriented heading. |
| Section title | `32–54px`, `1.05–1.15` | `28–40px` | Avoid stacking several large headings. |
| Card title | `18–25px`, `1.2–1.35` | Same | Write for scanning. |
| Body large | `18–21px`, `1.5–1.65` | `17–20px` | Introductory explanation. |
| Body | `16px`, `1.5–1.65` | `16px` | Default reading size. |
| Supporting | `14px`, `1.5–1.6` | `14px` | Hints and secondary explanation. |
| Metadata | `12–13px`, `1.4–1.55` | `12–13px` | Never use below 12px for meaningful content. |

### Typography rules

- Use sentence case. Uppercase is limited to short eyebrows or metadata and must not carry the only meaning.
- Headings use strong weight and modest negative tracking; body copy uses normal tracking.
- Avoid weights that are unavailable in the loaded font. Prefer `700–800`; unusual values in existing CSS are visual intent, not a requirement to fetch extra font files.
- Keep ordinary reading lines around 45–75 characters. Form help and legal explanation may be narrower.
- Do not force fixed heights on translated text.
- Respect browser text zoom up to at least 200% without clipping or loss of action.

## Spacing

Use a 4px base with an 8px rhythm for most layout decisions.

| Token | Value | Typical use |
| --- | --- | --- |
| `space-1` | `4px` | Tight icon/text adjustment. |
| `space-2` | `8px` | Related inline items. |
| `space-3` | `12px` | Compact control gap. |
| `space-4` | `16px` | Default internal gap. |
| `space-5` | `20px` | Card and field grouping. |
| `space-6` | `24px` | Standard card padding. |
| `space-8` | `32px` | Section grouping. |
| `space-10` | `40px` | Major separation in a task flow. |
| `space-12` | `48px` | Large screen section break. |
| `space-16` | `64px` | Desktop page framing. |
| `space-20` | `80px` | Expressive public-page spacing only. |

Spacing communicates relationship:

- 8–12px inside a control or between a label and hint;
- 16–24px between related fields or list items;
- 32–48px between distinct decisions;
- 64px or more only between major public-page sections.

Do not solve hierarchy by adding large empty areas inside transactional screens.

## Radius

| Token | Value | Use |
| --- | --- | --- |
| `radius-control` | `10–12px` | Inputs, selects and compact controls. |
| `radius-button` | `12–14px` | Buttons. |
| `radius-card` | `16–18px` | Standard cards, alerts and grouped content. |
| `radius-panel` | `26–30px` | Large public or workspace containers. |
| `radius-pill` | `999px` | Short status labels only. |
| `radius-round` | `50%` | Icons, steps and avatars. |

A page should normally use no more than two card radii. Do not make every text fragment a pill.

## Elevation

- Default controls and grouped cards use borders, not shadows.
- Large workspace panels may use a restrained shadow similar to `0 28px 80px rgba(11,31,51,.10)`.
- Hover elevation is optional and must not be the only interaction signal.
- Dialogs may use stronger elevation plus a clear backdrop.
- Do not stack multiple floating card layers.

## Layout

- Public content max width: about `1280px`.
- Workspace max width: about `1380px`.
- Reading content max width: `720–900px`, depending on complexity.
- Default desktop page padding: `32–64px`.
- Default mobile page padding: `16–20px`; dense workspace shells may use `12px` only when the inner card restores readable padding.
- Existing responsive thresholds around `900px` and `560px` are preferred until a component proves it needs a local container-based rule.
- Build mobile first at `360px`, then tablet and desktop. Desktop is not a stretched mobile card.
- Use one main column for consequential forms. A two-column form is allowed only for short, strongly related values and must collapse in logical reading order.

## Controls

- Minimum pointer target: `44 × 44px`; primary actions are normally at least `52–54px` tall.
- Inputs are normally at least `52px` tall.
- Focus ring: visible, high contrast and offset where possible. A route-blue ring at about 20–30% opacity may accompany a solid border change.
- Disabled controls must remain readable and explain the condition nearby. Never use opacity alone to hide important labels.

## Icons

- Standard icon canvas: `20px` or `24px`.
- Compact status mark: `16–20px`.
- Feature or issue mark: `40–54px` container.
- Use a consistent 1.75–2px stroke for interface icons.
- Icons supplement text; they do not replace unfamiliar legal or procedural labels.

## Motion tokens

| Token | Value | Use |
| --- | --- | --- |
| `motion-fast` | `120–160ms` | Hover, focus and pressed feedback. |
| `motion-base` | `180–240ms` | Accordion, selection and small state transition. |
| `motion-slow` | `280–360ms` | Large panel entrance when it genuinely aids orientation. |
| `ease-standard` | `ease-out` or a restrained standard curve | Most transitions. |

Animate opacity and transform where possible. Never animate deadlines, errors or safety warnings to attract attention repeatedly. Respect `prefers-reduced-motion` and remove non-essential motion.

## Token introduction rule

A new token is justified when the same semantic need appears in at least two places or is expected to recur. A one-off value must still be explainable by the hierarchy above. Do not introduce a second token for a visually similar but semantically identical role.
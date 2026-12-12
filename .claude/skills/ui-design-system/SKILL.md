---
name: ui-design-system
description: Define, inspect, or extend design tokens, component standards, typography, layout, and interaction patterns. Use when establishing or changing a product's visual system.
---

# UI Design System

## Objective
Create a small, coherent set of rules that produces consistent screens without blocking justified exceptions.

## Read first
Read only the relevant files under `design-knowledge/`:
- `principles/design-principles.md`
- `principles/information-density.md`
- `foundations/typography.md`
- `foundations/color-system.md`
- `foundations/spacing-layout.md`
- `components/component-guidelines.md`
- `patterns/interaction-patterns.md`

## Procedure

1. Inspect the current repository for existing tokens, CSS variables, theme configuration, component primitives, and conventions.
2. Reuse existing standards where sound. Do not create a second token system accidentally.
3. Define semantic tokens, not only raw palette values:
   - foreground / muted foreground
   - background / surface / elevated surface
   - border / divider
   - primary / secondary / destructive / success / warning
   - focus ring
4. Define a limited type scale and spacing scale. Use consistent line heights and readable line lengths.
5. Define component behavior and states, not merely appearance.
6. Document responsive behavior and accessibility requirements.
7. Provide migration notes when changing existing tokens or components.

## Guardrails

- Do not hardcode repeated values when a token is appropriate.
- Do not introduce color solely for decoration.
- Maintain sufficient text and control contrast.
- Avoid excessive shadows, borders, radii, and nested cards.
- Keep focus indicators visible and keyboard interaction functional.
- A component guideline must explain when to use the component and when not to use it.

## Deliverables
For a new system: token proposal, component inventory, interaction conventions, accessibility notes, and adoption plan.
For an existing system: audit findings, minimal changes, compatibility risks, and updated documentation.

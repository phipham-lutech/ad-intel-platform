---
name: ui-implementation
description: Implement UI from an approved design brief, screen specification, reference, or existing design system. Use for React, Next.js, and frontend implementation tasks.
---

# UI Implementation

## Objective
Implement the specified experience faithfully while preserving maintainability, accessibility, and product consistency.

## Before coding

1. Read the approved screen spec and relevant design-knowledge references.
2. Inspect the existing app structure, routing, component library, styling approach, and nearby screens.
3. Identify reusable components and data contracts.
4. Confirm missing requirements that materially affect structure. Do not block on minor aesthetic ambiguity; use documented defaults and record assumptions.

## Implementation rules

- Follow existing framework and repository conventions.
- Compose from existing primitives before creating new components.
- Separate domain behavior from presentation where appropriate.
- Use semantic HTML and accessible names.
- Support keyboard navigation and visible focus.
- Implement meaningful loading, empty, error, disabled, success, and validation states.
- Ensure forms communicate labels, required state, errors, and submission feedback.
- Ensure tables support scanning, alignment, sorting/filtering affordances when required, and responsive fallback.
- Avoid fake functionality, dead buttons, placeholder links, and decorative controls that look interactive.
- Use realistic content lengths; do not validate layout only with short placeholder strings.
- Avoid arbitrary pixel values when established tokens exist.
- Keep responsive behavior intentional rather than merely shrinking desktop layout.

## Visual implementation checklist

- Does the page hierarchy match the specification?
- Are alignment, spacing, and component sizing consistent?
- Is the most important action visually clear?
- Is the content density appropriate for the user task?
- Are long labels, empty states, and error states handled?
- Do interactive states exist and work?
- Does the page remain usable at target viewport sizes?

## Completion report

Summarize changed files, reusable components, states implemented, responsive behavior, tests run, and any deviation from the specification. Do not claim visual QA unless a rendered page was inspected.

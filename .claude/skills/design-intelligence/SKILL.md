---
name: design-intelligence
description: Analyze product requirements and establish a defensible UI design direction before implementation. Use for new screens, redesigns, complex UI flows, or when design direction is unclear.
---

# Design Intelligence

## Objective
Translate product intent into design decisions. Do not jump directly from a vague request to JSX/CSS.

## Process

1. **Frame the product context**
   - Product type and domain
   - Primary user roles
   - Most frequent and highest-value tasks
   - User expertise and operating environment
   - Data sensitivity, risk, and operational constraints

2. **Classify the interface**
   - Marketing / content / commerce / SaaS admin / developer tool / data-heavy operations / consumer app
   - Identify whether the experience is task-oriented, exploratory, monitoring-oriented, or transactional.

3. **Establish information hierarchy**
   - Primary action and primary information
   - Secondary controls and supporting information
   - Rarely used or advanced controls
   - What should be visible immediately versus progressively disclosed

4. **Set design direction**
   - Density: compact / balanced / spacious
   - Tone: neutral / expressive / technical / editorial / playful / enterprise
   - Layout model: navigation shell, workspace, split view, canvas, table-first, etc.
   - Visual emphasis: typography, alignment, color, shape, imagery, or data visualization
   - Explain why the direction serves the task.

5. **Inspect references**
   - Prefer references supplied by the user or already approved in `design-knowledge/references/`.
   - Extract reusable principles, not superficial imitation.
   - Identify what should not be copied (content, brand assets, unsuitable interaction, irrelevant layout).

6. **Record decisions**
   - Create or update a design brief using `templates/design-brief.md`.
   - List assumptions and unresolved questions explicitly.
   - For a substantial screen, create a screen spec using `templates/screen-spec.md`.

## Output format

Return:
- Product and user context
- Key user tasks
- Information hierarchy
- Proposed design direction and rationale
- Layout and component approach
- Interaction and responsive considerations
- Accessibility considerations
- Assumptions / open questions
- Visual risks to validate

## Quality bar

A good direction is specific enough that another engineer can implement it consistently. “Modern, clean, intuitive” is not a design direction. State observable decisions such as content density, column behavior, navigation placement, type hierarchy, and emphasis strategy.

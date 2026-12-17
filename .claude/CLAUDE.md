# Design Engineering Operating Rules

When a task changes UI, follow these rules:

1. **Understand before styling.** Identify user role, primary task, information hierarchy, content density, interaction states, responsive needs, and accessibility constraints.
2. **Inspect the existing product.** Read existing design tokens, components, routes, and nearby screens before proposing new patterns.
3. **Use the design knowledge.** Consult `design-knowledge/` and the relevant skill. Do not load every reference file unless needed.
4. **Specify before implementing.** For substantial screens, write a concise screen specification covering hierarchy, layout, components, states, responsive behavior, and unresolved decisions.
5. **Prefer coherent systems.** Use a consistent spacing scale, type scale, semantic color roles, radii, elevation, and interaction patterns. Avoid arbitrary one-off values.
6. **Avoid generic AI UI.** Do not default to gradients, oversized hero headings, excessive rounded cards, decorative blobs, unnecessary glassmorphism, or repeated dashboard-card grids. Use them only when justified by the product.
7. **Respect information density.** Admin tools, developer tools, and data-heavy screens should optimize scanning, comparison, and task completion—not empty visual spectacle.
8. **Implement real states.** Include loading, empty, error, disabled, hover, focus, active, and validation states where relevant.
9. **Verify visually.** When browser access is available, inspect the rendered page at desktop and mobile/tablet sizes appropriate to the task. Fix meaningful visual defects before completion.
10. **Balance table columns.** Every data table uses `DataTable`'s default `layout="even"`: the first column's left
    inset equals the last column's right inset (12px), and all spare width is split into equal gaps between columns (at
    least 24px). Never let one column, or the space after the last column, soak up the slack. Mark the name column with
    `grow` (capped at 480px, truncates when space runs out). See `design-knowledge/components/component-guidelines.md`.
11. **Report honestly.** State what was implemented, which routes/viewports were inspected, what remains uncertain, and whether visual QA was actually performed.

For UI work, choose the smallest relevant skill:
- Discovery and design direction: `design-intelligence`
- Tokens and component rules: `ui-design-system`
- Coding the UI: `ui-implementation`
- Screenshot review and refinement: `visual-qa`

Never describe a design as “beautiful”, “polished”, or “pixel-perfect” without concrete evidence.

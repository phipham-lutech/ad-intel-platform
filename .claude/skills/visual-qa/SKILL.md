---
name: visual-qa
description: Review rendered UI using browser screenshots, identify visual and interaction defects, and drive focused refinement. Use after UI implementation or when a screen looks wrong.
---

# Visual QA

## Objective
Evaluate the rendered interface—not just source code—and produce actionable corrections.

## Preconditions
- Identify the route and required app startup command.
- Determine target viewport sizes from the task. Default: desktop 1440×900 and mobile 390×844 unless the product requires other sizes.
- Use the project's existing browser automation. Prefer Playwright when available.
- If the app cannot be run or browser inspection is unavailable, state that limitation and perform only a static review.

## Review sequence

1. Start the app using the repository's documented command.
2. Navigate to the target route and wait for fonts, data, and layout to stabilize.
3. Capture screenshots at target viewport sizes.
4. Inspect the screenshots. Do not infer visual success from DOM or build output alone.
5. Review:
   - hierarchy and scan path
   - spacing rhythm and alignment
   - typography and wrapping
   - content density
   - color and contrast
   - component consistency
   - responsive overflow and reflow
   - visible interaction states
   - empty/loading/error states when relevant
6. Report defects with severity, location, evidence, and concrete fix.
7. Fix high-impact issues first. Avoid unrelated redesign.
8. Re-capture screenshots and verify the corrections.
9. Run relevant functional and accessibility checks.

## Severity

- **P0**: blocks task completion, inaccessible critical action, severe layout break.
- **P1**: major hierarchy, overflow, contrast, or responsive defect.
- **P2**: noticeable inconsistency, awkward spacing, poor wrapping, weak affordance.
- **P3**: minor polish with low user impact.

## QA report
Use `templates/visual-qa-report.md`. Include:
- route and viewport
- screenshot artifact paths
- findings ordered by severity
- recommended/fixed changes
- remaining issues
- whether a second screenshot pass was completed

## Rules
- Do not fabricate screenshot observations.
- Do not use subjective statements without describing the observable issue.
- Do not endlessly iterate. Normally perform up to two focused refinement passes, then report remaining trade-offs.
- Preserve approved design decisions unless evidence shows they fail usability or consistency.

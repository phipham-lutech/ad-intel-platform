# Interaction Patterns

For every interactive component, define:
- Default state
- Hover state (pointer devices)
- Focus-visible state (keyboard)
- Active/pressed state
- Disabled state
- Loading state where applicable
- Success/error feedback
- Keyboard behavior
- Touch behavior

## Navigation
- Clearly distinguish current location from hover/focus.
- Preserve predictable navigation placement.
- Do not rely on icon-only controls without accessible names and discoverable meaning.

## Feedback
- Use inline validation for field-level errors.
- Use toast/snackbar for brief outcomes that do not require user action.
- Use persistent banners for important state that remains relevant.
- Confirm destructive actions when they are consequential or difficult to reverse.

## Motion
- Use motion to explain state change or spatial relationships.
- Keep transitions brief and non-blocking.
- Respect reduced-motion preferences.

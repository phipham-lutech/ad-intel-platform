import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { LabelBadge } from "./LabelBadge";
import { renderWithI18n } from "./test-utils";

import type { Label } from "./LabelBadge";

const cases: [Label, string][] = [
  ["winner", "bg-success-soft text-success"],
  ["candidate", "bg-primary-soft text-primary-soft-fg"],
  ["learning", "bg-neutral-badge text-neutral-badge-fg"],
  ["fatigued", "bg-warning-soft text-warning"],
  ["underperform", "bg-destructive-soft text-destructive"],
];

describe("LabelBadge", () => {
  it.each(cases)("renders %s as text with its semantic colors", (label, classes) => {
    renderWithI18n(<LabelBadge label={label} />);
    const badge = screen.getByText(label);
    for (const cls of classes.split(" ")) expect(badge).toHaveClass(cls);
  });

  it("never relies on color alone: every label has visible text", () => {
    for (const [label] of cases) {
      const { unmount } = renderWithI18n(<LabelBadge label={label} />);
      expect(screen.getByText(label).textContent).toBe(label);
      unmount();
    }
  });

  it("omits the platform-only flag by default", () => {
    renderWithI18n(<LabelBadge label="candidate" />);
    expect(screen.queryByText("platform-only")).not.toBeInTheDocument();
  });

  it("shows a platform-only flag with an explanation tooltip", async () => {
    const user = userEvent.setup();
    renderWithI18n(<LabelBadge label="candidate" platformOnly />);
    await user.hover(screen.getByText("platform-only"));
    expect((await screen.findByRole("tooltip")).textContent).toContain("Adjust");
  });
});

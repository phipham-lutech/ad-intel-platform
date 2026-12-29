import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { LabelBadge } from "./LabelBadge";
import { renderWithI18n } from "./test-utils";

import type { Label } from "./LabelBadge";

const display = (label: Label): string => `${label.charAt(0).toUpperCase()}${label.slice(1)}`;

const cases: [Label, string][] = [
  ["winner", "bg-mint"],
  ["candidate", "bg-logo-mid"],
  ["learning", "bg-mark-idle"],
  ["fatigued", "bg-sun"],
  ["underperform", "bg-coral"],
];

describe("LabelBadge", () => {
  it.each(cases)("renders %s as text beside a block of its color", (label, color) => {
    renderWithI18n(<LabelBadge label={label} />);
    const block = screen.getByText(display(label)).querySelector("[aria-hidden]");
    expect(block).toHaveClass(color);
  });

  it("never relies on color alone: every label has visible text", () => {
    for (const [label] of cases) {
      const { unmount } = renderWithI18n(<LabelBadge label={label} />);
      expect(screen.getByText(display(label)).textContent).toBe(display(label));
      unmount();
    }
  });

  it("omits the platform-only flag by default", () => {
    renderWithI18n(<LabelBadge label="candidate" />);
    expect(screen.queryByText("Platform-only")).not.toBeInTheDocument();
  });

  it("shows a platform-only flag with an explanation tooltip", async () => {
    const user = userEvent.setup();
    renderWithI18n(<LabelBadge label="candidate" platformOnly />);
    await user.hover(screen.getByText("Platform-only"));
    expect((await screen.findByRole("tooltip")).textContent).toContain("Adjust");
  });
});

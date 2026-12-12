import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { renderWithI18n } from "./test-utils";
import { TrustDot } from "./TrustDot";

describe("TrustDot", () => {
  it.each([
    [95, "good"],
    [82, "good"],
    [81, "warn"],
    [70, "warn"],
    [69, "low"],
    [0, "low"],
  ])("maps trust %s to the %s level", (value, level) => {
    renderWithI18n(<TrustDot value={value} />);
    expect(screen.getByTestId("trust-dot")).toHaveAttribute("data-level", level);
    expect(screen.getByText(String(value))).toBeInTheDocument();
  });

  it("keeps the level readable without color", () => {
    renderWithI18n(<TrustDot value={91} />);
    expect(screen.getByText("Tốt")).toHaveClass("sr-only");
  });

  it("shows the three components in the tooltip", async () => {
    const user = userEvent.setup();
    renderWithI18n(<TrustDot value={88} breakdown={{ coverage: 96, freshness: 88, revisionStability: 91 }} />);
    await user.hover(screen.getByText("88"));
    const tip = (await screen.findByRole("tooltip")).textContent;
    expect(tip).toContain("Coverage 96");
    expect(tip).toContain("Freshness 88");
    expect(tip).toContain("Revision Stability 91");
  });

  it("honours custom thresholds from a Formula Version", () => {
    renderWithI18n(<TrustDot value={75} goodThreshold={70} warnThreshold={50} />);
    expect(screen.getByTestId("trust-dot")).toHaveAttribute("data-level", "good");
  });

  it("renders missing trust as Pending, never as a number", () => {
    renderWithI18n(<TrustDot value={null} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByTestId("trust-dot")).not.toBeInTheDocument();
  });
});

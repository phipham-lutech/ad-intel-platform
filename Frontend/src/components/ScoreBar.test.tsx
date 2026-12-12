import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { ScoreBar } from "./ScoreBar";
import { renderWithI18n } from "./test-utils";

describe("ScoreBar", () => {
  it("shows the number and a meter on a 0-100 scale", () => {
    renderWithI18n(<ScoreBar score={84} />);
    expect(screen.getByText("84")).toBeInTheDocument();
    const meter = screen.getByRole("meter");
    expect(meter).toHaveAttribute("aria-valuenow", "84");
    expect(meter).toHaveAttribute("aria-valuemin", "0");
    expect(meter).toHaveAttribute("aria-valuemax", "100");
  });

  it("fills the bar proportionally", () => {
    renderWithI18n(<ScoreBar score={37} />);
    expect(screen.getByTestId("score-fill")).toHaveStyle({ width: "37%" });
  });

  it("clamps out-of-range scores", () => {
    renderWithI18n(<ScoreBar score={140} />);
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "100");
  });

  it("renders a score of zero as 0, not Pending", () => {
    renderWithI18n(<ScoreBar score={0} />);
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });

  it("renders a missing score as Pending with the Peer Group reason", async () => {
    const user = userEvent.setup();
    renderWithI18n(<ScoreBar score={null} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
    await user.hover(screen.getByText("—"));
    expect((await screen.findByRole("tooltip")).textContent).toContain("Peer Group");
  });
});

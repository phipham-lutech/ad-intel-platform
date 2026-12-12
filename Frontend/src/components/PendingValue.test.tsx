import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { PendingValue } from "./PendingValue";
import { renderWithI18n } from "./test-utils";

describe("PendingValue", () => {
  it.each([null, undefined])("shows an em dash for %s and never zero", (value) => {
    renderWithI18n(<PendingValue value={value} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("exposes a Pending name to assistive technology", () => {
    renderWithI18n(<PendingValue value={null} />);
    expect(screen.getByText("Pending")).toHaveClass("sr-only");
  });

  it("shows the Pending tooltip with the reason on hover", async () => {
    const user = userEvent.setup();
    renderWithI18n(<PendingValue value={null} reason="Adjust chưa trả số liệu" />);
    await user.hover(screen.getByText("—"));
    expect((await screen.findByRole("tooltip")).textContent).toBe("Pending · Adjust chưa trả số liệu");
  });

  it("shows the tooltip on keyboard focus", async () => {
    const user = userEvent.setup();
    renderWithI18n(<PendingValue value={null} />);
    await user.tab();
    expect((await screen.findByRole("tooltip")).textContent).toBe("Pending");
  });

  it.each([
    [0, "0"],
    ["0", "0"],
    ["0.0000", "0.0000"],
  ])("renders a confirmed zero %s as a value", (value, text) => {
    renderWithI18n(<PendingValue value={value} />);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });

  it("treats a non-finite number as pending", () => {
    renderWithI18n(<PendingValue value={Number.NaN} />);
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("applies the formatter to real values only", () => {
    const format = (v: string | number): string => `$${String(v)}`;
    const { rerender } = renderWithI18n(<PendingValue value="12.5" format={format} />);
    expect(screen.getByText("$12.5")).toBeInTheDocument();
    rerender(<PendingValue value={null} format={format} />);
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});

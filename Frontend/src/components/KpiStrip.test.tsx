import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { KpiStrip } from "./KpiStrip";
import { renderWithI18n } from "./test-utils";

import type { KpiItem } from "./KpiStrip";

const items: KpiItem[] = [
  {
    key: "spend",
    label: "Spend",
    value: "$412,860",
    tip: "Tổng chi quy USD",
    delta: { text: "8.4%", direction: "up", better: "higher" },
  },
  { key: "installs", label: "Installs", value: null, tip: "Attributed Installs · Adjust" },
  { key: "cpi", label: "CPI", value: "$1.42", delta: { text: "3.1%", direction: "up", better: "lower" } },
  { key: "roas", label: "ROAS D7", value: "0%" },
];

describe("KpiStrip", () => {
  it("renders label, value and comparison per cell inside one labelled group", () => {
    renderWithI18n(<KpiStrip items={items} comparisonLabel="vs kỳ trước" ariaLabel="Chỉ số chính" />);
    const group = screen.getByRole("group", { name: "Chỉ số chính" });
    expect(within(group).getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText("$412,860")).toBeInTheDocument();
    expect(screen.getAllByText("vs kỳ trước").length).toBeGreaterThan(0);
  });

  it("colors an improvement as success and a regression as destructive, inverted for lower-is-better metrics", () => {
    renderWithI18n(<KpiStrip items={items} ariaLabel="Chỉ số chính" />);
    expect(screen.getByTestId("kpi-delta-spend")).toHaveClass("text-success");
    expect(screen.getByTestId("kpi-delta-cpi")).toHaveClass("text-destructive");
  });

  it("states the direction in words, not only by color or arrow", () => {
    renderWithI18n(<KpiStrip items={items} ariaLabel="Chỉ số chính" />);
    expect(within(screen.getByTestId("kpi-delta-spend")).getByText("tăng")).toHaveClass("sr-only");
  });

  it("keeps a known but incomplete value and says why it is incomplete", async () => {
    const user = userEvent.setup();
    const partial = [{ key: "cpi", label: "CPI", value: "$1.42", partialReason: "Thiếu số Adjust" }];
    renderWithI18n(<KpiStrip items={partial} ariaLabel="Chỉ số chính" />);
    expect(screen.getByText("$1.42")).toBeInTheDocument();
    await user.hover(screen.getByText("Chưa đủ"));
    expect((await screen.findByRole("tooltip")).textContent).toContain("Thiếu số Adjust");
  });

  it("shows a Pending value as an em dash with tooltip, never zero", async () => {
    const user = userEvent.setup();
    renderWithI18n(<KpiStrip items={items} ariaLabel="Chỉ số chính" />);
    const cell = screen.getByTestId("kpi-installs");
    expect(within(cell).getByText("—")).toBeInTheDocument();
    await user.hover(within(cell).getByText("—"));
    expect((await screen.findByRole("tooltip")).textContent).toContain("Pending");
  });

  it("keeps a confirmed zero as 0", () => {
    renderWithI18n(<KpiStrip items={items} ariaLabel="Chỉ số chính" />);
    expect(within(screen.getByTestId("kpi-roas")).getByText("0%")).toBeInTheDocument();
  });

  it("renders skeleton cells while loading", () => {
    renderWithI18n(<KpiStrip items={items} loading ariaLabel="Chỉ số chính" />);
    expect(screen.getByRole("group", { name: "Chỉ số chính" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("$412,860")).not.toBeInTheDocument();
    expect(screen.getByText("Spend")).toBeInTheDocument();
  });

  it("shows the info tooltip on keyboard focus", async () => {
    const user = userEvent.setup();
    renderWithI18n(<KpiStrip items={items} ariaLabel="Chỉ số chính" />);
    await user.tab();
    expect((await screen.findByRole("tooltip")).textContent).toBe("Tổng chi quy USD");
  });
});

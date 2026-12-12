import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ChartPanel } from "./ChartPanel";
import { renderWithI18n } from "./test-utils";

const legend = [
  { label: "Spend", color: "var(--primary)" },
  { label: "ROAS D7", color: "var(--accent)" },
  { label: "Cohort chưa đủ D7", color: "var(--surface-muted)", dashed: true },
];

describe("ChartPanel", () => {
  it("renders a titled region with legend and chart content", () => {
    renderWithI18n(
      <ChartPanel title="Spend & ROAS D7" legend={legend}>
        <div data-testid="chart">chart</div>
      </ChartPanel>,
    );
    expect(screen.getByRole("region", { name: "Spend & ROAS D7" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Spend & ROAS D7" })).toBeInTheDocument();
    expect(screen.getByText("ROAS D7")).toBeInTheDocument();
    expect(screen.getByText("Cohort chưa đủ D7")).toBeInTheDocument();
    expect(screen.getByTestId("chart")).toBeInTheDocument();
  });

  it("can render its title one level lower when nested under a section", () => {
    renderWithI18n(
      <ChartPanel title="Nested" headingLevel={4}>
        <div />
      </ChartPanel>,
    );
    expect(screen.getByRole("heading", { level: 4, name: "Nested" })).toBeInTheDocument();
  });

  it("renders header actions", () => {
    renderWithI18n(
      <ChartPanel title="T" actions={<button type="button">Export</button>}>
        <div />
      </ChartPanel>,
    );
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
  });

  it("shows a loading skeleton instead of the chart", () => {
    renderWithI18n(
      <ChartPanel title="T" status="loading">
        <div data-testid="chart" />
      </ChartPanel>,
    );
    expect(screen.queryByTestId("chart")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Đang tải")).toHaveClass("sr-only");
  });

  it("shows the empty state", () => {
    renderWithI18n(
      <ChartPanel title="T" status="empty">
        <div data-testid="chart" />
      </ChartPanel>,
    );
    expect(screen.queryByTestId("chart")).not.toBeInTheDocument();
    expect(screen.getByText("Chưa có dữ liệu")).toBeInTheDocument();
  });

  it("shows the error state with retry", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    renderWithI18n(
      <ChartPanel title="T" status="error" onRetry={onRetry}>
        <div data-testid="chart" />
      </ChartPanel>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

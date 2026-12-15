import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { SeriesChart } from "./SeriesChart";

const percent = (value: number): string => `${String(Math.round(value * 100))}%`;

const renderChart = () =>
  render(
    <SeriesChart
      ariaLabel="Spend và ROAS"
      tableHeader="Ngày"
      pendingText="Pending"
      categories={["01/12", "02/12", "03/12", "04/12"]}
      panes={[
        { label: "ROAS D7", format: percent, references: [{ value: 1, label: "Break-even" }] },
        { label: "Spend", format: String },
      ]}
      series={[
        {
          key: "roas",
          label: "ROAS D7",
          type: "line",
          color: "blue",
          values: [0.9, 1.3, 0.8, null],
          format: percent,
          annotate: true,
        },
        { key: "spend", label: "Spend", type: "bar", color: "sky", pane: 1, values: [10, 20, 30, 40], format: String },
      ]}
    />,
  );

describe("SeriesChart", () => {
  it("stacks each measure in its own pane with its own scale and labels the extremes", () => {
    renderChart();
    expect(screen.getAllByTestId("bar-spend")).toHaveLength(4);
    expect(screen.getAllByTestId("dot-roas")).toHaveLength(3);
    const notes = screen.getAllByTestId("note-roas").map((note) => note.textContent);
    expect(notes).toEqual(["130%", "80%"]);
    expect(screen.getByText("Break-even 100%")).toBeInTheDocument();
  });

  it("walks the days with the arrow keys and shows every series in one readout", async () => {
    const user = userEvent.setup();
    renderChart();
    await user.tab();
    await user.keyboard("{ArrowLeft}");
    const tooltip = screen.getByTestId("chart-tooltip");
    expect(tooltip).toHaveTextContent("04/12");
    expect(within(tooltip).getByText("Pending")).toBeInTheDocument();
    await user.keyboard("{Home}");
    expect(screen.getByTestId("chart-tooltip")).toHaveTextContent("90%");
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("chart-tooltip")).not.toBeInTheDocument();
  });
});

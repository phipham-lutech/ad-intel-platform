import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { renderWithI18n } from "../../../components/test-utils";

import { FigureTable } from "./SortableFigureTable";

import type { ColumnGroup } from "./SortableFigureTable";

interface Row {
  id: string;
  spend: number;
  ctr: number | null;
  ads: number;
}

const ROWS: Row[] = Array.from({ length: 25 }, (_, index) => ({
  id: `row-${String(index + 1).padStart(2, "0")}`,
  spend: (index * 7) % 25,
  ctr: index === 3 ? null : index,
  ads: index * 2,
}));

const GROUPS: ColumnGroup<Row>[] = [
  {
    id: "delivery",
    label: "Delivery",
    columns: [
      {
        id: "spend",
        header: "Spend",
        priority: 1,
        sortValue: (row) => row.spend,
        cell: (row) => `$${String(row.spend)}`,
        split: (row, stream) => (stream === "ad" ? `ads ${String(row.ads)}` : "none"),
      },
      { id: "ctr", header: "CTR", priority: 2, sortValue: (row) => row.ctr, cell: (row) => String(row.ctr ?? "-") },
    ],
  },
];

const renderTable = () =>
  renderWithI18n(
    <FigureTable
      caption="Bảng thử"
      first={{
        header: "Mã",
        cell: (row) => row.id,
        sortValue: (row) => row.id,
        direction: "asc",
        name: (row) => row.id,
      }}
      totalLabel="Tổng"
      groups={GROUPS}
      total={{ id: "total", spend: 300, ctr: 12, ads: 600 }}
      rows={ROWS}
      getRowId={(row) => row.id}
    />,
  );

const bodyIds = (): string[] =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .filter((row) => row.closest("tbody") !== null && within(row).queryAllByRole("rowheader").length > 0)
    .map((row) => within(row).getAllByRole("rowheader")[0]?.textContent ?? "");

describe("FigureTable", () => {
  it("shows the ten largest Spend rows and adds ten more at a time", async () => {
    const user = userEvent.setup();
    renderTable();
    expect(bodyIds()).toHaveLength(10);
    expect(screen.getByRole("cell", { name: "$24" })).toBeInTheDocument();
    expect(screen.getByText("Đang hiện 10/25")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Xem thêm 10" }));
    expect(bodyIds()).toHaveLength(20);
    await user.click(screen.getByRole("button", { name: "Xem thêm 5" }));
    expect(bodyIds()).toHaveLength(25);
    expect(screen.queryByRole("button", { name: /Xem thêm/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Thu gọn" }));
    expect(bodyIds()).toHaveLength(10);
  });

  it("sorts any column, flips on a second click and keeps missing values last", async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(screen.getByRole("button", { name: "Sắp xếp theo Delivery CTR" }));
    expect(bodyIds()[0]).toBe("row-25");
    await user.click(screen.getByRole("button", { name: "Sắp xếp theo Delivery CTR" }));
    expect(bodyIds()[0]).toBe("row-01");
    expect(screen.getByRole("columnheader", { name: /CTR/ })).toHaveAttribute("aria-sort", "ascending");
    await user.click(screen.getByRole("button", { name: "Xem thêm 10" }));
    await user.click(screen.getByRole("button", { name: "Xem thêm 5" }));
    expect(bodyIds().at(-1)).toBe("row-04");
  });

  it("splits an expanded row into Ads, IAP and Sub under the same columns", async () => {
    const user = userEvent.setup();
    renderTable();
    expect(screen.queryByText("ads 48")).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Tách Ads, IAP, Sub của row-25" });
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("ads 48")).toBeInTheDocument();
  });
});

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";

import { i18n } from "../i18n";

import { DataTable } from "./DataTable";
import { PendingValue } from "./PendingValue";
import { renderWithI18n } from "./test-utils";

import type { DataTableColumn, DataTableProps } from "./DataTable";

interface Row {
  id: string;
  name: string;
  spend: string;
  installs: string | null;
}

const rows: Row[] = [
  { id: "c1", name: "Alpha campaign", spend: "1200", installs: "340" },
  { id: "c2", name: "Beta campaign", spend: "0", installs: null },
  { id: "c3", name: "Gamma campaign", spend: "88.5", installs: "0" },
];

const columns: DataTableColumn<Row>[] = [
  { id: "name", header: "Campaign", cell: (r) => r.name, sticky: true },
  { id: "spend", header: "Spend", align: "right", sortable: true, cell: (r) => `$${r.spend}` },
  {
    id: "installs",
    header: "Installs",
    align: "right",
    sortable: true,
    headerTip: "Attributed Installs · Adjust",
    cell: (r) => <PendingValue value={r.installs} />,
  },
];

const baseProps: DataTableProps<Row> = {
  caption: "Campaigns",
  columns,
  rows,
  getRowId: (r) => r.id,
  rowLabel: (r) => r.name,
};

describe("DataTable structure", () => {
  it("renders an accessible table with header and one row per item", () => {
    renderWithI18n(<DataTable {...baseProps} />);
    const table = screen.getByRole("table", { name: "Campaigns" });
    expect(within(table).getAllByRole("columnheader")).toHaveLength(3);
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getByText("Alpha campaign")).toBeInTheDocument();
  });

  it("right-aligns numeric columns with tabular numerals", () => {
    renderWithI18n(<DataTable {...baseProps} />);
    const cell = screen.getByText("$1200").closest("td");
    expect(cell).toHaveClass("num");
    expect(screen.getByRole("columnheader", { name: "Spend" })).toHaveClass("text-right");
  });

  it("pins the first column and the header", () => {
    renderWithI18n(<DataTable {...baseProps} />);
    expect(screen.getByRole("columnheader", { name: "Campaign" })).toHaveClass("sticky", "left-0");
    expect(screen.getByText("Alpha campaign").closest("td")).toHaveClass("sticky", "left-0");
    expect(screen.getByRole("columnheader", { name: "Spend" })).toHaveClass("sticky", "top-[var(--sticky-top)]");
  });

  it("keeps a focused control in its cell when the columns are rebuilt", () => {
    const withAction = (label: string): DataTableColumn<Row>[] => [
      { id: "action", header: "Action", cell: (r) => <button type="button">{`${label} ${r.name}`}</button> },
    ];
    const table = (label: string) => (
      <I18nextProvider i18n={i18n}>
        <DataTable {...baseProps} columns={withAction(label)} />
      </I18nextProvider>
    );
    const { rerender } = render(table("Stop"));
    const button = screen.getByRole("button", { name: "Stop Alpha campaign" });
    button.focus();
    rerender(table("Start"));
    expect(screen.getByRole("button", { name: "Start Alpha campaign" })).toBe(button);
    expect(button).toHaveFocus();
  });

  it("contains screen-reader-only content inside its own scroll container", () => {
    renderWithI18n(<DataTable {...baseProps} />);
    const scroller = screen.getByRole("table", { name: "Campaigns" }).parentElement;
    expect(scroller).toHaveClass("relative");
    expect(scroller?.className).not.toMatch(/(^|\s)(overflow-(y-)?(auto|scroll)|max-h-)/);
  });

  it("pages a long loaded list by itself", async () => {
    const user = userEvent.setup();
    renderWithI18n(<DataTable {...baseProps} pageSize={2} />);
    expect(screen.getByText("Alpha campaign")).toBeInTheDocument();
    expect(screen.queryByText("Gamma campaign")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sau" }));
    expect(screen.getByText("Gamma campaign")).toBeInTheDocument();
    expect(screen.queryByText("Alpha campaign")).not.toBeInTheDocument();
  });

  it("keeps Pending as an em dash and a confirmed zero as 0", () => {
    renderWithI18n(<DataTable {...baseProps} />);
    const betaRow = screen.getByText("Beta campaign").closest("tr");
    expect(betaRow).not.toBeNull();
    expect(within(betaRow as HTMLElement).getByText("—")).toBeInTheDocument();
    const gammaRow = screen.getByText("Gamma campaign").closest("tr") as HTMLElement;
    expect(within(gammaRow).getByText("0")).toBeInTheDocument();
    expect(within(gammaRow).queryByText("—")).not.toBeInTheDocument();
  });

  it("shows a header tooltip on hover", async () => {
    const user = userEvent.setup();
    renderWithI18n(<DataTable {...baseProps} />);
    await user.hover(screen.getByText("Installs"));
    expect((await screen.findByRole("tooltip")).textContent).toBe("Attributed Installs · Adjust");
  });
});

describe("DataTable sorting", () => {
  it("marks the sorted column with aria-sort", () => {
    renderWithI18n(<DataTable {...baseProps} sort={{ columnId: "spend", direction: "desc" }} onSortChange={vi.fn()} />);
    expect(screen.getByRole("columnheader", { name: /Spend/ })).toHaveAttribute("aria-sort", "descending");
    expect(screen.getByRole("columnheader", { name: /Installs/ })).toHaveAttribute("aria-sort", "none");
    expect(screen.getByRole("columnheader", { name: "Campaign" })).not.toHaveAttribute("aria-sort");
  });

  it("cycles none -> asc -> desc -> none through onSortChange", async () => {
    const user = userEvent.setup();
    const onSortChange = vi.fn();
    const { rerender } = renderWithI18n(<DataTable {...baseProps} sort={null} onSortChange={onSortChange} />);
    await user.click(screen.getByRole("button", { name: /Spend/ }));
    expect(onSortChange).toHaveBeenLastCalledWith({ columnId: "spend", direction: "asc" });
    rerender(<DataTable {...baseProps} sort={{ columnId: "spend", direction: "asc" }} onSortChange={onSortChange} />);
    await user.click(screen.getByRole("button", { name: /Spend/ }));
    expect(onSortChange).toHaveBeenLastCalledWith({ columnId: "spend", direction: "desc" });
    rerender(<DataTable {...baseProps} sort={{ columnId: "spend", direction: "desc" }} onSortChange={onSortChange} />);
    await user.click(screen.getByRole("button", { name: /Spend/ }));
    expect(onSortChange).toHaveBeenLastCalledWith(null);
  });

  it("flips back to ascending instead of clearing when the list is always sorted", async () => {
    const user = userEvent.setup();
    const onSortChange = vi.fn();
    renderWithI18n(
      <DataTable
        {...baseProps}
        sort={{ columnId: "spend", direction: "desc" }}
        onSortChange={onSortChange}
        alwaysSorted
      />,
    );
    await user.click(screen.getByRole("button", { name: /Spend/ }));
    expect(onSortChange).toHaveBeenLastCalledWith({ columnId: "spend", direction: "asc" });
  });

  it("does not render sort buttons for non-sortable columns", () => {
    renderWithI18n(<DataTable {...baseProps} onSortChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
  });
});

describe("DataTable rows", () => {
  it("makes rows focusable and activates them with click and Enter", async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    renderWithI18n(<DataTable {...baseProps} onRowClick={onRowClick} />);
    await user.click(screen.getByText("Alpha campaign"));
    expect(onRowClick).toHaveBeenLastCalledWith(rows[0]);
    const row = screen.getByText("Beta campaign").closest("tr") as HTMLElement;
    row.focus();
    await user.keyboard("{Enter}");
    expect(onRowClick).toHaveBeenLastCalledWith(rows[1]);
  });

  it("leaves rows the predicate rejects out of the tab order and ignores clicks on them", async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    renderWithI18n(<DataTable {...baseProps} onRowClick={onRowClick} isRowClickable={(row) => row.id !== "c2"} />);
    expect(screen.getByText("Alpha campaign").closest("tr")).toHaveAttribute("tabindex", "0");
    expect(screen.getByText("Beta campaign").closest("tr")).not.toHaveAttribute("tabindex");
    await user.click(screen.getByText("Beta campaign"));
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("does not make rows interactive without a handler", () => {
    renderWithI18n(<DataTable {...baseProps} />);
    expect(screen.getByText("Alpha campaign").closest("tr")).not.toHaveAttribute("tabindex");
  });
});

describe("DataTable selection", () => {
  it("toggles a row without triggering row activation", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onRowClick = vi.fn();
    renderWithI18n(
      <DataTable {...baseProps} onRowClick={onRowClick} selection={{ selectedIds: new Set<string>(), onChange }} />,
    );
    await user.click(screen.getByRole("checkbox", { name: "Chọn Alpha campaign" }));
    expect(onChange).toHaveBeenCalledWith(new Set(["c1"]));
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("selects and clears every row from the header checkbox, with a mixed state", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = renderWithI18n(
      <DataTable {...baseProps} selection={{ selectedIds: new Set<string>(), onChange }} />,
    );
    await user.click(screen.getByRole("checkbox", { name: "Chọn tất cả" }));
    expect(onChange).toHaveBeenLastCalledWith(new Set(["c1", "c2", "c3"]));
    rerender(<DataTable {...baseProps} selection={{ selectedIds: new Set(["c1"]), onChange }} />);
    expect(screen.getByRole("checkbox", { name: "Chọn tất cả" })).toBePartiallyChecked();
    rerender(<DataTable {...baseProps} selection={{ selectedIds: new Set(["c1", "c2", "c3"]), onChange }} />);
    await user.click(screen.getByRole("checkbox", { name: "Chọn tất cả" }));
    expect(onChange).toHaveBeenLastCalledWith(new Set());
  });
});

describe("DataTable states", () => {
  it("shows skeleton rows while loading and hides stale data", () => {
    renderWithI18n(<DataTable {...baseProps} status="loading" skeletonRows={4} />);
    expect(screen.getByRole("table")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Alpha campaign")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("skeleton-row")).toHaveLength(4);
    expect(screen.getByText("Đang tải")).toHaveClass("sr-only");
  });

  it("shows the empty state inside the table when there are no rows", () => {
    renderWithI18n(<DataTable {...baseProps} rows={[]} emptyState={<p>Không có campaign</p>} />);
    expect(screen.getByText("Không có campaign")).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(3);
  });

  it("falls back to the default empty state", () => {
    renderWithI18n(<DataTable {...baseProps} rows={[]} />);
    expect(screen.getByText("Chưa có dữ liệu")).toBeInTheDocument();
  });

  it("shows the error state with retry", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    renderWithI18n(<DataTable {...baseProps} status="error" onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("DataTable pagination", () => {
  const pagination = { from: 16, to: 30, total: 120, hasPrevious: true, hasNext: true };

  it("shows the visible range and navigates", async () => {
    const user = userEvent.setup();
    const onPrevious = vi.fn();
    const onNext = vi.fn();
    renderWithI18n(<DataTable {...baseProps} pagination={{ ...pagination, onPrevious, onNext }} />);
    expect(screen.getByText("16–30 / 120")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Trước" }));
    await user.click(screen.getByRole("button", { name: "Sau" }));
    expect(onPrevious).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("disables buttons at the boundaries", () => {
    renderWithI18n(
      <DataTable
        {...baseProps}
        pagination={{ ...pagination, hasPrevious: false, hasNext: false, onPrevious: vi.fn(), onNext: vi.fn() }}
      />,
    );
    expect(screen.getByRole("button", { name: "Trước" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sau" })).toBeDisabled();
  });

  it("omits the total when unknown (cursor pagination)", () => {
    renderWithI18n(
      <DataTable
        {...baseProps}
        pagination={{ from: 1, to: 15, hasPrevious: false, hasNext: true, onPrevious: vi.fn(), onNext: vi.fn() }}
      />,
    );
    expect(screen.getByText("1–15")).toBeInTheDocument();
  });
});

import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { FilterBar } from "./FilterBar";
import { DEFAULT_FILTERS } from "./filters";
import { renderWithI18n } from "./test-utils";

const apps = [
  { id: "com.lutech.solitaire", name: "Solitaire Pro" },
  { id: "com.lutech.sudoku", name: "Sudoku Zen" },
];
const now = new Date("2026-12-13T02:15:00Z");

describe("FilterBar", () => {
  it("renders three labelled selects and a date range button with the current values", () => {
    renderWithI18n(<FilterBar value={{ ...DEFAULT_FILTERS, os: "ios" }} onChange={vi.fn()} apps={apps} now={now} />);
    const group = screen.getByRole("group", { name: "Bộ lọc" });
    expect(within(group).getAllByRole("combobox")).toHaveLength(3);
    expect(screen.getByRole("combobox", { name: "App" })).toHaveDisplayValue("Tất cả App");
    expect(screen.getByRole("combobox", { name: "OS" })).toHaveDisplayValue("iOS");
    expect(screen.getByRole("combobox", { name: "Ad Platform" })).toHaveDisplayValue("Mọi nền tảng");
    expect(screen.getByRole("button", { name: "Khoảng ngày: 30 ngày, từ 2026-11-13 đến 2026-12-12" })).toBeVisible();
  });

  it("lists the apps passed in and the fixed OS, platform and range options", () => {
    renderWithI18n(<FilterBar value={DEFAULT_FILTERS} onChange={vi.fn()} apps={apps} now={now} />);
    const optionsOf = (name: string): string[] =>
      within(screen.getByRole("combobox", { name }))
        .getAllByRole("option")
        .map((o) => o.textContent);
    expect(optionsOf("App")).toEqual(["Tất cả App", "Solitaire Pro", "Sudoku Zen"]);
    expect(optionsOf("OS")).toEqual(["Android + iOS", "Android", "iOS"]);
    expect(optionsOf("Ad Platform")).toEqual(["Mọi nền tảng", "Meta", "Google", "TikTok"]);
  });

  it("emits the next full state when one filter changes", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(<FilterBar value={DEFAULT_FILTERS} onChange={onChange} apps={apps} now={now} />);
    await user.selectOptions(screen.getByRole("combobox", { name: "Ad Platform" }), "tiktok");
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_FILTERS, platform: "tiktok" });
    await user.selectOptions(screen.getByRole("combobox", { name: "App" }), "com.lutech.sudoku");
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_FILTERS, app: "com.lutech.sudoku" });
    await user.click(screen.getByRole("button", { name: /^Khoảng ngày/ }));
    await user.click(screen.getByRole("button", { name: "7 ngày" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_FILTERS, range: "7d" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps an app id that is not in the list selectable instead of silently resetting", () => {
    renderWithI18n(
      <FilterBar value={{ ...DEFAULT_FILTERS, app: "com.unknown.app" }} onChange={vi.fn()} apps={apps} now={now} />,
    );
    expect(screen.getByRole("combobox", { name: "App" })).toHaveDisplayValue("com.unknown.app");
  });

  it("shows the resolved date window inside the range button", () => {
    renderWithI18n(<FilterBar value={DEFAULT_FILTERS} onChange={vi.fn()} apps={apps} now={now} />);
    const trigger = screen.getByRole("button", { name: /^Khoảng ngày/ });
    expect(trigger).toHaveTextContent("30 ngày");
    expect(trigger).toHaveTextContent("13/11–12/12");
  });

  it("applies a custom day range", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(<FilterBar value={DEFAULT_FILTERS} onChange={onChange} apps={apps} now={now} />);
    await user.click(screen.getByRole("button", { name: /^Khoảng ngày/ }));
    const dialog = screen.getByRole("dialog", { name: "Khoảng ngày" });
    const from = within(dialog).getByLabelText("Từ ngày");
    const to = within(dialog).getByLabelText("Đến ngày");
    await user.clear(from);
    await user.type(from, "2026-11-01");
    await user.clear(to);
    await user.type(to, "2026-11-20");
    expect(within(dialog).getByText("20 ngày")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Áp dụng" }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...DEFAULT_FILTERS,
      range: "custom",
      window: { from: "2026-11-01", to: "2026-11-20" },
    });
  });

  it("shows the custom window on the button", () => {
    renderWithI18n(
      <FilterBar
        value={{ ...DEFAULT_FILTERS, range: "custom", window: { from: "2026-11-01", to: "2026-11-30" } }}
        onChange={vi.fn()}
        apps={apps}
        now={now}
      />,
    );
    expect(screen.getByRole("button", { name: /^Khoảng ngày: Tùy chọn/ })).toHaveTextContent("01/11–30/11");
  });

  it.each([
    ["2026-12-01", "2026-11-20", "Ngày bắt đầu phải trước hoặc trùng ngày kết thúc"],
    ["2026-08-01", "2026-12-01", "Đang chọn 123 ngày, tối đa 92 ngày"],
    ["2026-12-01", "2026-12-13", "Ngày kết thúc muộn nhất là 2026-12-12"],
  ])("blocks the invalid custom range %s → %s", async (fromDay, toDay, message) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(<FilterBar value={DEFAULT_FILTERS} onChange={onChange} apps={apps} now={now} />);
    await user.click(screen.getByRole("button", { name: /^Khoảng ngày/ }));
    const dialog = screen.getByRole("dialog");
    await user.clear(within(dialog).getByLabelText("Từ ngày"));
    await user.type(within(dialog).getByLabelText("Từ ngày"), fromDay);
    await user.clear(within(dialog).getByLabelText("Đến ngày"));
    await user.type(within(dialog).getByLabelText("Đến ngày"), toDay);
    expect(within(dialog).getByText(message)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Áp dụng" })).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes the range panel on Escape and returns focus to the button", async () => {
    const user = userEvent.setup();
    renderWithI18n(<FilterBar value={DEFAULT_FILTERS} onChange={vi.fn()} apps={apps} now={now} />);
    const trigger = screen.getByRole("button", { name: /^Khoảng ngày/ });
    await user.click(trigger);
    expect(screen.getByRole("button", { name: "30 ngày" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("can disable every control while data loads", () => {
    renderWithI18n(<FilterBar value={DEFAULT_FILTERS} onChange={vi.fn()} apps={apps} now={now} disabled />);
    for (const select of screen.getAllByRole("combobox")) expect(select).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Khoảng ngày/ })).toBeDisabled();
  });

  it("is operable with the keyboard", async () => {
    const user = userEvent.setup();
    renderWithI18n(<FilterBar value={DEFAULT_FILTERS} onChange={vi.fn()} apps={apps} now={now} />);
    await user.tab();
    expect(screen.getByRole("combobox", { name: "App" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("combobox", { name: "OS" })).toHaveFocus();
  });
});

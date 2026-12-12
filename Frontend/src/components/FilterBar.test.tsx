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
  it("renders the four global filters as labelled selects with the current values", () => {
    renderWithI18n(<FilterBar value={{ ...DEFAULT_FILTERS, os: "ios" }} onChange={vi.fn()} apps={apps} now={now} />);
    const group = screen.getByRole("group", { name: "Bộ lọc" });
    expect(within(group).getAllByRole("combobox")).toHaveLength(4);
    expect(screen.getByRole("combobox", { name: "App" })).toHaveDisplayValue("Tất cả App");
    expect(screen.getByRole("combobox", { name: "OS" })).toHaveDisplayValue("iOS");
    expect(screen.getByRole("combobox", { name: "Ad Platform" })).toHaveDisplayValue("Mọi nền tảng");
    expect(screen.getByRole("combobox", { name: "Khoảng ngày" })).toHaveDisplayValue("30 ngày");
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
    expect(optionsOf("Khoảng ngày")).toEqual(["7 ngày", "14 ngày", "30 ngày", "90 ngày"]);
  });

  it("emits the next full state when one filter changes", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithI18n(<FilterBar value={DEFAULT_FILTERS} onChange={onChange} apps={apps} now={now} />);
    await user.selectOptions(screen.getByRole("combobox", { name: "Ad Platform" }), "tiktok");
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_FILTERS, platform: "tiktok" });
    await user.selectOptions(screen.getByRole("combobox", { name: "App" }), "com.lutech.sudoku");
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_FILTERS, app: "com.lutech.sudoku" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Khoảng ngày" }), "7d");
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_FILTERS, range: "7d" });
  });

  it("keeps an app id that is not in the list selectable instead of silently resetting", () => {
    renderWithI18n(
      <FilterBar value={{ ...DEFAULT_FILTERS, app: "com.unknown.app" }} onChange={vi.fn()} apps={apps} now={now} />,
    );
    expect(screen.getByRole("combobox", { name: "App" })).toHaveDisplayValue("com.unknown.app");
  });

  it("shows the resolved date window next to the range select instead of inside it", () => {
    renderWithI18n(<FilterBar value={DEFAULT_FILTERS} onChange={vi.fn()} apps={apps} now={now} />);
    expect(screen.getByText("13/11–12/12")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Khoảng ngày" })).toHaveDisplayValue("30 ngày");
  });

  it("can disable every control while data loads", () => {
    renderWithI18n(<FilterBar value={DEFAULT_FILTERS} onChange={vi.fn()} apps={apps} now={now} disabled />);
    for (const select of screen.getAllByRole("combobox")) expect(select).toBeDisabled();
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

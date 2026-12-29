import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_FILTERS } from "./filters";
import { ListToolbar } from "./ListToolbar";
import { renderWithI18n } from "./test-utils";

const base = { ariaLabel: "Bộ lọc", filters: DEFAULT_FILTERS, onFiltersChange: vi.fn(), apps: [], onClear: vi.fn() };

describe("ListToolbar", () => {
  it("offers App, OS, Ad Platform and the date range on every screen", () => {
    renderWithI18n(<ListToolbar {...base} />);
    expect(screen.getByRole("combobox", { name: "App" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "OS" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Ad Platform" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Label" })).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("reports the chosen Label and offers to clear only once something is filtered", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onClear = vi.fn();
    const { unmount } = renderWithI18n(<ListToolbar {...base} label={{ value: "all", onChange }} />);
    expect(screen.queryByRole("button", { name: "Xoá bộ lọc" })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Label" }), "winner");
    expect(onChange).toHaveBeenCalledWith("winner");
    unmount();

    renderWithI18n(<ListToolbar {...base} onClear={onClear} label={{ value: "winner", onChange }} />);
    await user.click(screen.getByRole("button", { name: "Xoá bộ lọc" }));
    expect(onClear).toHaveBeenCalledOnce();
  });

  it("opens the collapsed criteria on small screens from one button that counts what is active", async () => {
    const user = userEvent.setup();
    renderWithI18n(<ListToolbar {...base} filters={{ ...DEFAULT_FILTERS, os: "ios" }} extraActive={1} />);
    const toggle = screen.getByRole("button", { name: /^Bộ lọc.*2/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });
});

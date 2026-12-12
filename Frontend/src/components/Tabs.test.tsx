import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Tabs } from "./Tabs";
import { renderWithI18n } from "./test-utils";

const items = [
  { value: "all", label: "Tất cả", count: 123 },
  { value: "winner", label: "winner", count: 21 },
  { value: "learning", label: "learning", count: 0 },
];

describe("Tabs", () => {
  it("renders a tablist with counts and marks the selected tab", () => {
    renderWithI18n(<Tabs items={items} value="winner" onValueChange={() => undefined} ariaLabel="Label" />);
    expect(screen.getByRole("tablist", { name: "Label" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.getByRole("tab", { name: /winner/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /Tất cả/ })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText("123")).toBeInTheDocument();
  });

  it("shows a count of zero as 0", () => {
    renderWithI18n(<Tabs items={items} value="all" onValueChange={() => undefined} ariaLabel="Label" />);
    expect(screen.getByRole("tab", { name: /learning/ })).toHaveTextContent("0");
  });

  it("calls onValueChange on click", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderWithI18n(<Tabs items={items} value="all" onValueChange={onValueChange} ariaLabel="Label" />);
    await user.click(screen.getByRole("tab", { name: /winner/ }));
    expect(onValueChange).toHaveBeenCalledWith("winner");
  });

  it("moves selection with the arrow keys", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderWithI18n(<Tabs items={items} value="all" onValueChange={onValueChange} ariaLabel="Label" />);
    await user.click(screen.getByRole("tab", { name: /Tất cả/ }));
    await user.keyboard("{ArrowRight}");
    expect(onValueChange).toHaveBeenLastCalledWith("winner");
  });

  it("renders trailing toolbar content on the right of the same row", () => {
    renderWithI18n(
      <Tabs
        items={items}
        value="all"
        onValueChange={() => undefined}
        ariaLabel="Label"
        trailing={<input aria-label="Tìm campaign" />}
      />,
    );
    expect(screen.getByRole("textbox", { name: "Tìm campaign" })).toBeInTheDocument();
  });

  it("supports a disabled tab", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderWithI18n(
      <Tabs
        items={[...items, { value: "x", label: "Chưa có", disabled: true }]}
        value="all"
        onValueChange={onValueChange}
        ariaLabel="Label"
      />,
    );
    await user.click(screen.getByRole("tab", { name: /Chưa có/ }));
    expect(onValueChange).not.toHaveBeenCalled();
  });
});

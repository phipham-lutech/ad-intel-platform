import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { GateChecklist } from "./GateChecklist";
import { renderWithI18n } from "./test-utils";

import type { GateResult } from "./GateChecklist";

const gates: GateResult[] = [
  { key: "days", status: "pass", actual: "9", threshold: "7" },
  { key: "spend", status: "pass", actual: "$3,100", threshold: "$2,500" },
  { key: "installs", status: "fail", actual: "310", threshold: "400" },
  { key: "trust", status: "na" },
  { key: "stability", status: "pass", actual: "74%", threshold: "68%" },
];

describe("GateChecklist chips", () => {
  it("renders five gates with accessible names that carry the status", () => {
    renderWithI18n(<GateChecklist gates={gates} />);
    const items = within(screen.getByRole("list", { name: "Gates" })).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(screen.getByLabelText("Days: đạt")).toBeInTheDocument();
    expect(screen.getByLabelText("Installs: chưa đạt")).toBeInTheDocument();
    expect(screen.getByLabelText("Trust: chưa tính")).toBeInTheDocument();
  });

  it("explains threshold and value in the tooltip", async () => {
    const user = userEvent.setup();
    renderWithI18n(<GateChecklist gates={gates} />);
    await user.hover(screen.getByLabelText("Installs: chưa đạt"));
    const tip = (await screen.findByRole("tooltip")).textContent;
    expect(tip).toContain("Installs");
    expect(tip).toContain("310 / 400");
  });

  it("is reachable with the keyboard", async () => {
    const user = userEvent.setup();
    renderWithI18n(<GateChecklist gates={gates} />);
    await user.tab();
    expect(screen.getByLabelText("Days: đạt")).toHaveFocus();
  });
});

describe("GateChecklist list", () => {
  it("renders one row per gate with numbering and detail", () => {
    renderWithI18n(<GateChecklist gates={gates} variant="list" />);
    expect(screen.getByText("G1 Days")).toBeInTheDocument();
    expect(screen.getByText("G3 Installs")).toBeInTheDocument();
    expect(screen.getByText("310 / 400")).toBeInTheDocument();
    expect(screen.getByText("74% / 68%")).toBeInTheDocument();
  });

  it("marks an unevaluated gate with a neutral state instead of a number", () => {
    renderWithI18n(<GateChecklist gates={gates} variant="list" />);
    const row = screen.getByText("G4 Trust").closest("li");
    expect(row).not.toBeNull();
    expect(row).toHaveTextContent("chưa tính");
  });

  it("explains each gate from an info button on click", async () => {
    const user = userEvent.setup();
    renderWithI18n(<GateChecklist gates={gates} variant="list" />);
    await user.click(screen.getByRole("button", { name: "Giải thích G3 Installs" }));
    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent("Attributed Install");
    expect(tip).toHaveTextContent("Thực tế 310 · Ngưỡng 400");
  });

  it("explains a gate on keyboard focus", async () => {
    const user = userEvent.setup();
    renderWithI18n(<GateChecklist gates={gates} variant="list" />);
    await user.tab();
    expect(screen.getByRole("button", { name: "Giải thích G1 Days" })).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Số ngày Campaign đã có Spend");
  });
});

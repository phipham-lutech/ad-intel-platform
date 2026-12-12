import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { confirmStepUp, mountSettings, setupSettingsServer, SLOW_QUERY_MS } from "../mocks/test-support";

const harness = setupSettingsServer();

describe("settings FX rates", () => {
  it("lists daily rates with provider and state", async () => {
    await mountSettings("/settings/fx");
    const table = await screen.findByRole("table", { name: "Tỷ giá theo ngày" });
    await waitFor(() => {
      expect(within(table).getAllByText("USD/VND").length).toBeGreaterThan(0);
    });
    expect(within(table).getAllByText("Vietcombank").length).toBeGreaterThan(0);
    expect(within(table).getAllByText("Provisional").length).toBeGreaterThan(0);
    expect(within(table).getAllByText("Ghi đè").length).toBeGreaterThan(1);
  });

  it("narrows the list by source currency", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/fx");
    const table = await screen.findByRole("table", { name: "Tỷ giá theo ngày" });
    await waitFor(() => {
      expect(within(table).getAllByText("USD/THB").length).toBeGreaterThan(0);
    });
    await user.selectOptions(screen.getByLabelText("Tiền tệ nguồn"), "USD");
    expect(within(table).getAllByText("USD/THB").length).toBeGreaterThan(0);
  });

  it("shows an error state when the rates cannot be loaded", async () => {
    harness.server.use(
      http.get("*/api/v1/fx-rates", () => HttpResponse.json({ code: "BOOM", params: {} }, { status: 500 })),
    );
    await mountSettings("/settings/fx");
    const alert = await screen.findByRole("alert", {}, { timeout: SLOW_QUERY_MS });
    expect(within(alert).getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  it("shows an empty state when the window has no rates", async () => {
    harness.server.use(http.get("*/api/v1/fx-rates", () => HttpResponse.json({ items: [] })));
    await mountSettings("/settings/fx");
    expect(await screen.findByText("Chưa có tỷ giá trong khoảng này")).toBeInTheDocument();
  });

  it("validates the override form before calling the API", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/fx");
    await user.click(await screen.findByRole("button", { name: "Ghi đè tỷ giá" }));
    const dialog = await screen.findByRole("dialog", { name: "Ghi đè tỷ giá" });
    await user.type(within(dialog).getByLabelText("Ngày"), "2026-13-45");
    await user.click(within(dialog).getByRole("button", { name: "Ghi đè" }));
    expect(within(dialog).getByText("Nhập ngày theo dạng YYYY-MM-DD")).toBeInTheDocument();
    expect(within(dialog).getByText("Nhập tỷ giá lớn hơn 0")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Xác thực lại" })).not.toBeInTheDocument();
  });

  it("overrides the rate of a day behind step-up and marks the row as overridden", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/fx");
    const table = await screen.findByRole("table", { name: "Tỷ giá theo ngày" });
    const buttons = await within(table).findAllByRole("button", { name: /Ghi đè tỷ giá USD\/VND ngày/ });
    const target = buttons[2] as HTMLElement;
    const label = target.getAttribute("aria-label") ?? "";
    await user.click(target);
    const dialog = await screen.findByRole("dialog", { name: "Ghi đè tỷ giá" });
    const rate = within(dialog).getByLabelText("Tỷ giá");
    await user.clear(rate);
    await user.type(rate, "25555.5");
    await user.click(within(dialog).getByRole("button", { name: "Ghi đè" }));
    await confirmStepUp(user);
    expect(await screen.findByText("Đã ghi đè tỷ giá")).toBeInTheDocument();
    await waitFor(() => {
      const row = within(screen.getByRole("table", { name: "Tỷ giá theo ngày" }))
        .getByRole("button", { name: label })
        .closest("tr") as HTMLElement;
      expect(row).toHaveTextContent("25,555.50");
      expect(row).toHaveTextContent("Ghi đè");
      expect(row).toHaveTextContent("Thủ công");
    });
  });
});

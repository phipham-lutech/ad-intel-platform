import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mountSettings, setupSettingsServer, SLOW_QUERY_MS } from "../mocks/test-support";

const harness = setupSettingsServer();

describe("settings apps and mapping", () => {
  it("lists apps with their Adjust token state", async () => {
    await mountSettings("/settings/apps");
    const table = await screen.findByRole("table", { name: "Danh sách App" });
    expect(await within(table).findByText("Block Jewel Puzzle")).toBeInTheDocument();
    expect(within(table).getAllByText("Chưa có token")).toHaveLength(3);
  });

  it("shows an error state with retry when apps fail to load", async () => {
    harness.server.use(
      http.get("*/api/v1/apps", () => HttpResponse.json({ code: "BOOM", params: {} }, { status: 500 })),
    );
    await mountSettings("/settings/apps");
    const alerts = await screen.findAllByRole("alert", {}, { timeout: SLOW_QUERY_MS });
    expect(within(alerts[0] as HTMLElement).getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  it("creates an App from the drawer after inline validation", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/apps");
    await user.click(await screen.findByRole("button", { name: "Thêm App" }));
    const drawer = await screen.findByRole("dialog", { name: "Thêm App" });
    await user.click(within(drawer).getByRole("button", { name: "Lưu App" }));
    expect(within(drawer).getByText("Nhập tên App")).toBeInTheDocument();
    expect(within(drawer).getByText(/Bundle ID gồm chữ/)).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText("Tên App"), "Tile Match");
    await user.type(within(drawer).getByLabelText("Bundle ID"), "com.lutech.tilematch");
    await user.selectOptions(within(drawer).getByLabelText("OS"), "ios");
    await user.click(within(drawer).getByRole("button", { name: "Lưu App" }));
    expect(await screen.findByText("Đã lưu App")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Danh sách App" });
    expect(await within(table).findByText("Tile Match")).toBeInTheDocument();
  });

  it("sets the Adjust app token of an App + OS and rejects invalid tokens", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/apps");
    const trigger = await screen.findByRole("button", { name: "Adjust app token của Block Jewel Puzzle (Android)" });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Adjust app token"), "bad token!");
    await user.click(within(dialog).getByRole("button", { name: "Lưu" }));
    expect(within(dialog).getByText("Token chỉ gồm chữ và số")).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText("Adjust app token"));
    await user.type(within(dialog).getByLabelText("Adjust app token"), "a1b2c3d4e5f6");
    await user.click(within(dialog).getByRole("button", { name: "Lưu" }));
    expect(await screen.findByText("Đã lưu Adjust token")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Danh sách App" });
    expect(await within(table).findByText("a1b2c3d4e5f6")).toBeInTheDocument();
  });

  it("assigns an App to an unmapped campaign and removes it from the list", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/apps");
    const table = await screen.findByRole("table", { name: "Campaign chưa gán App" });
    expect(await within(table).findByText("BS_AND_VN_AEO_1212")).toBeInTheDocument();
    const select = await screen.findByLabelText("Gán App cho BS_AND_VN_AEO_1212");
    const row = within(table).getByText("BS_AND_VN_AEO_1212").closest("tr") as HTMLElement;
    expect(within(row).getByRole("button", { name: "Gán" })).toBeDisabled();
    await user.selectOptions(select, await within(select).findByRole("option", { name: "Sort Master 3D · Android" }));
    await user.click(within(row).getByRole("button", { name: "Gán" }));
    expect(await screen.findByText("Đã gán BS_AND_VN_AEO_1212 cho App")).toBeInTheDocument();
    await waitFor(() => {
      expect(
        within(screen.getByRole("table", { name: "Campaign chưa gán App" })).queryByText("BS_AND_VN_AEO_1212"),
      ).not.toBeInTheDocument();
    });
  });

  it("shows an empty state when every campaign has an App", async () => {
    harness.server.use(http.get("*/api/v1/campaigns", () => HttpResponse.json({ items: [], next_cursor: null })));
    await mountSettings("/settings/apps");
    expect(await screen.findByText("Mọi Campaign đã có App")).toBeInTheDocument();
  });
});

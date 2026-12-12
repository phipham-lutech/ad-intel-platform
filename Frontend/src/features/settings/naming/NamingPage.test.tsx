import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { confirmStepUp, mountSettings, setupSettingsServer } from "../mocks/test-support";

const harness = setupSettingsServer();

describe("settings naming convention", () => {
  it("lists the versions of the first tracked Ad Account, newest first", async () => {
    await mountSettings("/settings/naming");
    const table = await screen.findByRole("table", { name: "Các version Naming Convention" });
    await within(table).findByText("v2");
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("v2");
    expect(rows[1]).toHaveTextContent("Đang dùng");
    expect(rows[2]).toHaveTextContent("v1");
    expect(rows[2]).toHaveTextContent("Đã thay thế");
  });

  it("explains how to continue when no Ad Account is tracked", async () => {
    harness.server.use(http.get("*/api/v1/ad-accounts", () => HttpResponse.json({ items: [], next_cursor: null })));
    await mountSettings("/settings/naming");
    expect(await screen.findByText("Chưa có Ad Account để cấu hình")).toBeInTheDocument();
  });

  it("previews a sample name with the selected version", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/naming");
    await user.type(await screen.findByLabelText("Tên mẫu"), "BS_UGC_hook-question_9x16_v2");
    await user.click(screen.getByRole("button", { name: "Thử" }));
    expect(await screen.findByText("Khớp quy ước")).toBeInTheDocument();
    expect(screen.getByText("UGC")).toBeInTheDocument();
    expect(screen.getByText("hook-question")).toBeInTheDocument();
    expect(screen.getByText("9x16")).toBeInTheDocument();
  });

  it("reports a name that does not match the convention", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/naming");
    await user.type(await screen.findByLabelText("Tên mẫu"), "oneword");
    await user.click(screen.getByRole("button", { name: "Thử" }));
    expect(await screen.findByText(/Không khớp/)).toBeInTheDocument();
  });

  it("validates the layout, then creates a new version behind step-up and lists it as active", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/naming");
    await user.click(await screen.findByRole("button", { name: "Tạo version mới" }));
    const drawer = await screen.findByRole("dialog", { name: "Tạo Naming Convention mới" });

    await user.clear(within(drawer).getByLabelText("Ký tự tách"));
    await user.click(within(drawer).getByRole("button", { name: "Tạo version" }));
    expect(within(drawer).getByText("Nhập một ký tự tách")).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText("Ký tự tách"), "-");
    await user.click(within(drawer).getByRole("button", { name: "Thêm thuộc tính" }));
    expect(within(drawer).getByText(/Ví dụ:/)).toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "Tạo version" }));

    await confirmStepUp(user);

    expect(await screen.findByText("Đã tạo version mới")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Các version Naming Convention" });
    expect(await within(table).findByText("v3")).toBeInTheDocument();
  });
});

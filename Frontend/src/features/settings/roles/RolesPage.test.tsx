import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { API_BASE_PATH } from "../../../api/client";
import { installAccessServer } from "../access/server";
import { confirmStepUp } from "../access/stepUpFlow.test-support";
import { renderAccess, signedInAs } from "../access/test-utils";

import { RolesPage } from "./RolesPage";

const backend = installAccessServer();

const systemRole = (name: RegExp) => screen.findByRole("button", { name });
const customRole = async (name: RegExp) =>
  within(await screen.findByRole("table", { name: "Role tùy chỉnh" })).findByRole("row", { name });

describe("RolesPage", () => {
  it("lists system roles from the lowest level up, with user count, permission count and 2FA flag", async () => {
    renderAccess(<RolesPage />);
    const ladder = within(await screen.findByRole("list", { name: "Role hệ thống" }));
    const rungs = ladder.getAllByRole("button");
    expect(rungs.map((rung) => rung.firstElementChild?.textContent)).toEqual([
      "Operator",
      "Leader",
      "Branch Admin",
      "System Admin",
    ]);
    const stored = backend.store().roles.find((role) => role.name === "System Admin");
    const top = within(rungs[3] as HTMLElement);
    expect(top.getByText("Bắt buộc 2FA")).toBeInTheDocument();
    expect(top.getByText(`${String(stored?.user_count)} user`)).toBeInTheDocument();
    expect(top.getByText(`${String(stored?.permissions.length)} quyền`)).toBeInTheDocument();
    const viewer = within(await customRole(/viewer/));
    expect(viewer.getByText("Tắt")).toBeInTheDocument();
    expect(viewer.getByText("Không ai")).toBeInTheDocument();
  });

  it("compares what every role may do, one row per area", async () => {
    renderAccess(<RolesPage />);
    const table = within(await screen.findByRole("table", { name: "So sánh quyền" }));
    const audit = within(await table.findByRole("row", { name: /^Audit/ }));
    const cells = audit.getAllByRole("cell").map((cell) => cell.textContent);
    expect(cells.slice(-5)).toEqual([
      "—Không có quyền",
      "—Không có quyền",
      "—Không có quyền",
      "Đầy đủ",
      "—Không có quyền",
    ]);
  });

  it("shows the empty state when there are no roles", async () => {
    backend.store().roles = [];
    renderAccess(<RolesPage />);
    expect(await screen.findByText("Chưa có role")).toBeInTheDocument();
  });

  it("edits a role matrix, toggles require_2fa and saves after step-up", async () => {
    const user = userEvent.setup();
    renderAccess(<RolesPage />);
    await user.click(await customRole(/viewer/));
    const drawer = await screen.findByRole("dialog");
    await user.click(await within(drawer).findByRole("button", { name: "insights.review, không có" }));
    await user.click(within(drawer).getByRole("button", { name: "overview.view, theo role" }));
    await user.click(within(drawer).getByRole("checkbox", { name: "Bắt buộc 2FA" }));
    await user.click(within(drawer).getByRole("button", { name: "Lưu" }));
    await confirmStepUp(user);
    await waitFor(() => {
      const viewer = backend.store().roles.find((role) => role.name === "viewer");
      expect(viewer?.require_2fa).toBe(true);
      expect(viewer?.permissions).toContain("insights.review");
      expect(viewer?.permissions).not.toContain("overview.view");
    });
  });

  it("creates a role and rejects an empty name", async () => {
    const user = userEvent.setup();
    renderAccess(<RolesPage />);
    await user.click(await screen.findByRole("button", { name: "Thêm role" }));
    const drawer = await screen.findByRole("dialog");
    await user.click(await within(drawer).findByRole("button", { name: "fx.view, không có" }));
    await user.click(within(drawer).getByRole("button", { name: "Lưu" }));
    expect(within(drawer).getByText("Nhập tên role")).toBeInTheDocument();
    expect(backend.store().roles).toHaveLength(5);
    await user.type(within(drawer).getByLabelText("Tên role"), "finance");
    await user.selectOptions(within(drawer).getByRole("combobox", { name: "Quản lý được" }), "leader");
    await user.click(within(drawer).getByRole("button", { name: "Lưu" }));
    await confirmStepUp(user);
    await waitFor(() => {
      expect(backend.store().roles.map((role) => role.name)).toContain("finance");
    });
    expect(backend.store().roles.at(-1)).toMatchObject({ level: "leader", permissions: ["fx.view"] });
  });

  it("surfaces a load failure with a retry", async () => {
    const user = userEvent.setup();
    let calls = 0;
    backend.server.use(
      http.get(`*${API_BASE_PATH}/roles`, () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json({ items: [] });
      }),
    );
    renderAccess(<RolesPage />);
    await user.click(await screen.findByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Chưa có role")).toBeInTheDocument();
  });

  it("deletes an unused custom role but explains why others cannot be deleted", async () => {
    const user = userEvent.setup();
    const finance = {
      id: "5a1d0c10-0000-4000-8000-000000000009",
      name: "finance",
      level: "member" as const,
      require_2fa: false,
      permissions: ["fx.view"],
      user_count: 0,
      is_system: false,
    };
    backend.store().roles.push(finance);
    renderAccess(<RolesPage />);
    await user.click(await systemRole(/^Operator/));
    const system = within(await screen.findByRole("dialog"));
    expect(await system.findByText("Role hệ thống không xóa được.")).toBeInTheDocument();
    expect(system.getByRole("button", { name: "Xóa role" })).toBeDisabled();
    await user.click(system.getByRole("button", { name: "Đóng" }));

    await user.click(await customRole(/finance/));
    await user.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Xóa role" }));
    const confirm = within(await screen.findByRole("dialog", { name: "Xóa role finance?" }));
    await user.click(confirm.getByRole("button", { name: "Xóa role" }));
    await confirmStepUp(user);
    expect(await screen.findByText("Đã xóa role")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("row", { name: /finance/ })).not.toBeInTheDocument();
    });
  });

  it("selects a whole feature at once", async () => {
    const user = userEvent.setup();
    renderAccess(<RolesPage />);
    await user.click(await customRole(/viewer/));
    const drawer = within(await screen.findByRole("dialog"));
    await user.click(await drawer.findByRole("button", { name: "Chọn tất cả quyền Creative" }));
    expect(drawer.getAllByRole("button", { name: /^creatives\..*, theo role$/ })).toHaveLength(4);
    await user.click(drawer.getByRole("button", { name: "Bỏ tất cả quyền Creative" }));
    expect(drawer.getAllByRole("button", { name: /^creatives\..*, không có$/ })).toHaveLength(4);
  });

  it("lets a System Admin change only the 2FA flag of the System Admin role", async () => {
    const user = userEvent.setup();
    renderAccess(<RolesPage />);
    await user.click(await systemRole(/^System Admin/));
    const drawer = within(await screen.findByRole("dialog"));
    expect(await drawer.findByText(/Role này luôn có mọi quyền/)).toBeInTheDocument();
    expect(drawer.getByLabelText("Tên role")).toBeDisabled();
    expect(drawer.queryByRole("button", { name: /Chọn tất cả/ })).not.toBeInTheDocument();
    await user.click(drawer.getByRole("checkbox", { name: "Bắt buộc 2FA" }));
    await user.click(drawer.getByRole("button", { name: "Lưu" }));
    await confirmStepUp(user);
    await waitFor(() => {
      expect(backend.store().roles[0]?.require_2fa).toBe(false);
    });
  });

  it("does not let a Branch Admin touch the System Admin role, nor change the level of a role in use", async () => {
    const user = userEvent.setup();
    backend.server.use(signedInAs({ permissions: ["roles.view", "roles.update"] }));
    renderAccess(<RolesPage />);
    await user.click(await systemRole(/^System Admin/));
    const system = within(await screen.findByRole("dialog"));
    expect(await system.findByText("Bạn chỉ có quyền xem role này.")).toBeInTheDocument();
    expect(system.getByRole("checkbox", { name: "Bắt buộc 2FA" })).toBeDisabled();
    await user.click(system.getByRole("button", { name: "Đóng" }));

    await user.click(await customRole(/viewer/));
    const viewer = within(await screen.findByRole("dialog"));
    expect(await viewer.findByText("Chỉ đổi được khi chưa user nào giữ role này.")).toBeInTheDocument();
    expect(viewer.getByRole("combobox", { name: "Quản lý được" })).toBeDisabled();
  });

  it("is read-only with roles.view alone", async () => {
    const user = userEvent.setup();
    backend.server.use(signedInAs({ permissions: ["roles.view"] }));
    renderAccess(<RolesPage />);
    await user.click(await customRole(/viewer/));
    const drawer = within(await screen.findByRole("dialog"));
    expect(await drawer.findByText("Bạn chỉ có quyền xem role này.")).toBeInTheDocument();
    expect(drawer.queryByRole("button", { name: /Lưu|Xóa role|Chọn tất cả/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Thêm role", hidden: true })).not.toBeInTheDocument();
  });
});

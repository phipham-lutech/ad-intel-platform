import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { LEADER_USER_ID, ROLE_IDS } from "../access/mocks/seed";
import { installAccessServer } from "../access/server";
import { confirmStepUp } from "../access/stepUpFlow.test-support";
import { renderAccess, signedInAs } from "../access/test-utils";

import { UsersPage } from "./UsersPage";

const backend = installAccessServer();
const MINH_ID = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b02";

const open = async (name: string) => {
  const user = userEvent.setup();
  renderAccess(<UsersPage />);
  await user.click(await screen.findByRole("row", { name: new RegExp(name) }));
  return { user, drawer: within(await screen.findByRole("dialog")) };
};

const userNamed = (name: string) => backend.store().users.find((item) => item.display_name === name);

const openCreate = async () => {
  const user = userEvent.setup();
  renderAccess(<UsersPage />);
  await user.click(await screen.findByRole("button", { name: "Thêm user" }));
  const drawer = within(await screen.findByRole("dialog", { name: "Thêm user" }));
  return { user, drawer, role: await drawer.findByRole("combobox", { name: "Role" }) };
};

describe("UsersPage: creating with a Role and custom permissions", () => {
  it("loads the Role defaults and keeps customised cells when the Role changes", async () => {
    const { user, drawer, role } = await openCreate();
    expect(drawer.queryByRole("table")).not.toBeInTheDocument();
    await user.selectOptions(role, "viewer");
    await user.click(drawer.getByLabelText("fx.view, không có"));
    await user.click(drawer.getByLabelText("insights.view, theo role"));
    await user.selectOptions(role, "Operator");
    expect(drawer.getByLabelText("creatives.merge_split, theo role")).toBeInTheDocument();
    expect(drawer.getByLabelText("fx.view, thêm riêng")).toBeInTheDocument();
    expect(drawer.getByLabelText("insights.view, bớt riêng")).toBeInTheDocument();
    expect(drawer.getByText(/2 quyền tùy chỉnh/)).toBeInTheDocument();
  });

  it("sends the Role together with the custom permissions", async () => {
    const { user, drawer, role } = await openCreate();
    await user.selectOptions(role, "Operator");
    await user.click(drawer.getByLabelText("fx.view, không có"));
    await user.type(drawer.getByLabelText("Email"), "new@lutech.vn");
    await user.type(drawer.getByLabelText("Tên hiển thị"), "Mới");
    await user.type(drawer.getByLabelText("Mật khẩu tạm"), "long-enough-1");
    await user.click(drawer.getByText("Tạo", { selector: "button" }));
    await confirmStepUp(user);
    await waitFor(() => {
      expect(userNamed("Mới")?.role_ids).toEqual([ROLE_IDS.operator]);
    });
    expect(backend.store().overrides.get(userNamed("Mới")?.id ?? "")).toEqual({ grant: ["fx.view"], revoke: [] });
  });
});

describe("UsersPage: editing", () => {
  it("previews the defaults of an unsaved Role and keeps the overrides after saving it", async () => {
    const overrides = { grant: ["fx.view"], revoke: [] };
    backend.store().overrides.set(MINH_ID, overrides);
    const { user, drawer } = await open("Trần Minh");
    await drawer.findByRole("button", { name: "fx.view, thêm riêng" });
    await user.selectOptions(drawer.getByRole("combobox", { name: "Role" }), "viewer");
    expect(drawer.getByText(/Đang xem trước quyền của role viewer.*Giữ nguyên 1 quyền tùy chỉnh/)).toBeInTheDocument();
    const cell = drawer.getByRole("button", { name: "creatives.merge_split, không có" });
    await user.click(cell);
    expect(cell).toHaveAttribute("data-state", "off");

    await user.click(drawer.getAllByRole("button", { name: "Lưu" })[0] as HTMLElement);
    await confirmStepUp(user);
    await waitFor(() => {
      expect(userNamed("Trần Minh")?.role_ids).toEqual([ROLE_IDS.viewer]);
    });
    await waitFor(() => {
      expect(drawer.queryByText(/Đang xem trước/)).not.toBeInTheDocument();
    });
    expect(backend.store().overrides.get(MINH_ID)).toEqual(overrides);
  });

  it("selects and deselects a whole feature, then goes back to the Role defaults", async () => {
    const { user, drawer } = await open("Trần Minh");
    await user.click(await drawer.findByRole("button", { name: "Chọn tất cả quyền Roles" }));
    expect(drawer.getAllByRole("button", { name: /^roles\..*, thêm riêng$/ })).toHaveLength(4);
    expect(drawer.getByRole("button", { name: "Chọn tất cả quyền Roles" })).toBeDisabled();
    await user.click(drawer.getByRole("button", { name: "Bỏ tất cả quyền Creative" }));
    expect(drawer.getAllByRole("button", { name: /^creatives\..*, bớt riêng$/ })).toHaveLength(4);
    await user.click(drawer.getByRole("button", { name: "Về mặc định của role" }));
    expect(drawer.queryByRole("button", { name: /thêm riêng$|bớt riêng$/ })).not.toBeInTheDocument();
  });

  it("unlocks a locked user", async () => {
    const { user, drawer } = await open("Lê Hòa");
    await user.click(await drawer.findByRole("button", { name: "Mở khóa" }));
    await confirmStepUp(user);
    await waitFor(() => {
      expect(userNamed("Lê Hòa")?.status).toBe("active");
    });
    expect(await screen.findByText("Đã mở khóa user")).toBeInTheDocument();
  });

  it("makes a user System Admin through the Role, taking them out of the Team", async () => {
    const { user, drawer } = await open("Trần Minh");
    const role = await drawer.findByRole("combobox", { name: "Role" });
    await within(role).findByRole("option", { name: "System Admin" });
    await user.selectOptions(role, "System Admin");
    expect(drawer.getByText("Khi lưu, user rời nhóm Puzzle.")).toBeInTheDocument();
    await user.click(drawer.getAllByRole("button", { name: "Lưu" })[0] as HTMLElement);
    await confirmStepUp(user);
    expect(await drawer.findByText(/System Admin luôn có mọi quyền/)).toBeInTheDocument();
    expect(drawer.queryByRole("table")).not.toBeInTheDocument();
    expect(userNamed("Trần Minh")?.role_ids).toEqual([ROLE_IDS.systemAdmin]);
    expect(backend.store().teams[0]?.member_ids).toEqual([]);
  });

  it("deletes a user after a confirmation and closes the drawer", async () => {
    const { user, drawer } = await open("Phạm An");
    await user.click(await drawer.findByRole("button", { name: "Xóa user" }));
    const confirm = within(await screen.findByRole("dialog", { name: "Xóa user Phạm An?" }));
    await user.click(confirm.getByRole("button", { name: "Xóa user" }));
    await confirmStepUp(user);
    expect(await screen.findByText("Đã xóa user")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("row", { name: /Phạm An/ })).not.toBeInTheDocument();
    expect(userNamed("Phạm An")).toBeUndefined();
  });

  it("does not offer to disable, demote or delete oneself", async () => {
    const { drawer } = await open("Nguyễn Linh");
    expect(await drawer.findByText("Không thể tự vô hiệu hóa tài khoản của mình")).toBeInTheDocument();
    expect(drawer.getByRole("combobox", { name: "Trạng thái" })).toBeDisabled();
    expect(drawer.queryByText("Thao tác nguy hiểm")).not.toBeInTheDocument();
  });
});

describe("UsersPage: what a limited admin sees", () => {
  it("is read-only with users.view alone", async () => {
    backend.server.use(signedInAs({ permissions: ["users.view"] }));
    const { drawer } = await open("Trần Minh");
    expect(await drawer.findByText("Bạn chỉ có quyền xem user này.")).toBeInTheDocument();
    await drawer.findByRole("table");
    expect(drawer.queryByRole("button", { name: /Lưu|Chọn tất cả|Xóa user/ })).not.toBeInTheDocument();
    expect(drawer.getByLabelText("Tên hiển thị")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Thêm user" })).not.toBeInTheDocument();
  });

  it("keeps System Admin out of reach of a Branch Admin", async () => {
    backend.server.use(signedInAs({ id: MINH_ID, permissions: ["users.view", "users.update", "users.delete"] }));
    const { user, drawer } = await open("Nguyễn Linh");
    expect(await drawer.findByText("Chỉ System Admin mới được sửa một System Admin.")).toBeInTheDocument();
    expect(drawer.queryByRole("button", { name: /Lưu|Xóa user/ })).not.toBeInTheDocument();
    await user.click(drawer.getByRole("button", { name: "Đóng" }));
    await user.click(await screen.findByRole("row", { name: /Phạm An/ }));
    const other = within(await screen.findByRole("dialog"));
    const role = await other.findByRole("combobox", { name: "Role" });
    expect(within(role).queryByRole("option", { name: "System Admin" })).not.toBeInTheDocument();
    expect(within(role).getByRole("option", { name: "Branch Admin" })).toBeInTheDocument();
  });

  it("lets a Leader customise permissions but not create, delete or change the Role", async () => {
    backend.server.use(
      signedInAs({
        id: LEADER_USER_ID,
        role_level: "leader",
        permissions: ["users.view", "users.update", "users.create", "users.delete", "insights.review"],
      }),
    );
    const { drawer } = await open("Trần Minh");
    expect(await drawer.findByText("Chỉ System Admin hoặc Branch Admin đổi được role.")).toBeInTheDocument();
    expect(drawer.getByRole("combobox", { name: "Role" })).toBeDisabled();
    expect(drawer.getByLabelText("Tên hiển thị")).toBeEnabled();
    expect(await drawer.findByRole("button", { name: "insights.review, theo role" })).not.toHaveAttribute(
      "aria-disabled",
    );
    expect(drawer.getByRole("button", { name: "fx.view, không có" })).toHaveAttribute("aria-disabled", "true");
    expect(drawer.queryByRole("button", { name: "Xóa user" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Thêm user", hidden: true })).not.toBeInTheDocument();
  });

  it("locks permissions the admin does not hold, also for select all", async () => {
    backend.server.use(
      signedInAs({
        permissions: ["users.view", "users.update", "roles.view"],
        app_scope: { all: false, app_ids: [] },
      }),
    );
    const { user, drawer } = await open("Trần Minh");
    const locked = await drawer.findByRole("button", { name: "roles.delete, không có" });
    await waitFor(() => {
      expect(drawer.getByRole("button", { name: "roles.view, không có" })).not.toHaveAttribute("aria-disabled");
    });
    expect(locked).toHaveAttribute("aria-disabled", "true");
    await user.click(locked);
    await user.click(drawer.getByRole("button", { name: "Chọn tất cả quyền Roles" }));
    expect(drawer.getByRole("button", { name: "roles.view, thêm riêng" })).toBeInTheDocument();
    expect(drawer.getByRole("button", { name: "roles.delete, không có" })).toBeInTheDocument();
    expect(drawer.getByRole("radio", { name: "Tất cả App" })).toBeDisabled();

    await user.click(drawer.getByRole("button", { name: "creatives.merge_split, theo role" }));
    await user.click(drawer.getByRole("button", { name: "creatives.merge_split, bớt riêng" }));
    expect(drawer.getByRole("button", { name: "creatives.merge_split, theo role" })).toBeInTheDocument();
  });
});

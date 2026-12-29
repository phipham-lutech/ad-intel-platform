import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { ROLE_IDS } from "../access/mocks/seed";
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
    await user.selectOptions(role, "operator");
    expect(drawer.getByLabelText("creatives.merge_split, theo role")).toBeInTheDocument();
    expect(drawer.getByLabelText("fx.view, thêm riêng")).toBeInTheDocument();
    expect(drawer.getByLabelText("insights.view, bớt riêng")).toBeInTheDocument();
    expect(drawer.getByText(/2 quyền tùy chỉnh/)).toBeInTheDocument();
  });

  it("sends the Role together with the custom permissions", async () => {
    const { user, drawer, role } = await openCreate();
    await user.selectOptions(role, "operator");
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
    await user.click(await drawer.findByRole("button", { name: "Chọn tất cả quyền roles" }));
    expect(drawer.getAllByRole("button", { name: /^roles\..*, thêm riêng$/ })).toHaveLength(4);
    expect(drawer.getByRole("button", { name: "Chọn tất cả quyền roles" })).toBeDisabled();
    await user.click(drawer.getByRole("button", { name: "Bỏ tất cả quyền creatives" }));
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

  it("grants Super Admin after a confirmation and replaces the matrix with a note", async () => {
    const { user, drawer } = await open("Trần Minh");
    await user.click(await drawer.findByRole("button", { name: "Cấp Super Admin" }));
    const confirm = within(await screen.findByRole("dialog", { name: "Cấp Super Admin cho Trần Minh?" }));
    await user.click(confirm.getByRole("button", { name: "Cấp Super Admin" }));
    await confirmStepUp(user);
    expect(await drawer.findByText(/Super Admin luôn có mọi quyền/)).toBeInTheDocument();
    expect(drawer.queryByRole("table")).not.toBeInTheDocument();
    expect(userNamed("Trần Minh")?.is_super_admin).toBe(true);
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

  it("cannot edit a Super Admin", async () => {
    backend.server.use(signedInAs({ id: MINH_ID, permissions: ["users.view", "users.update", "users.delete"] }));
    const { drawer } = await open("Nguyễn Linh");
    expect(await drawer.findByText("Chỉ Super Admin mới được sửa một Super Admin.")).toBeInTheDocument();
    expect(drawer.queryByRole("button", { name: /Lưu|Xóa user|Super Admin/ })).not.toBeInTheDocument();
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
    await user.click(drawer.getByRole("button", { name: "Chọn tất cả quyền roles" }));
    expect(drawer.getByRole("button", { name: "roles.view, thêm riêng" })).toBeInTheDocument();
    expect(drawer.getByRole("button", { name: "roles.delete, không có" })).toBeInTheDocument();
    expect(drawer.getByRole("radio", { name: "Tất cả App" })).toBeDisabled();

    await user.click(drawer.getByRole("button", { name: "creatives.merge_split, theo role" }));
    await user.click(drawer.getByRole("button", { name: "creatives.merge_split, bớt riêng" }));
    expect(drawer.getByRole("button", { name: "creatives.merge_split, theo role" })).toBeInTheDocument();
  });
});

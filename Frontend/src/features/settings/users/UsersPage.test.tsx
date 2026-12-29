import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { API_BASE_PATH } from "../../../api/client";
import { ROLE_IDS } from "../access/mocks/seed";
import { installAccessServer } from "../access/server";
import { confirmStepUp } from "../access/stepUpFlow.test-support";
import { renderAccess, signedInAs } from "../access/test-utils";

import { UsersPage } from "./UsersPage";

const backend = installAccessServer();
const server = backend.server;

const openUser = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(await screen.findByRole("row", { name: new RegExp(name) }));
  return screen.findByRole("dialog");
};

describe("UsersPage: list states", () => {
  it("shows a loading state, then the users with roles, 2FA and scope", async () => {
    renderAccess(<UsersPage />);
    expect(screen.getAllByTestId("skeleton-row").length).toBeGreaterThan(0);
    const row = await screen.findByRole("row", { name: /Trần Minh/ });
    expect(within(row).getByText("Operator")).toBeInTheDocument();
    expect(within(row).getByText("2 App")).toBeInTheDocument();
    expect(within(row).getByText("Puzzle")).toBeInTheDocument();
    expect(within(await screen.findByRole("row", { name: /Nguyễn Linh/ })).getByText("Tất cả App")).toBeInTheDocument();
  });

  it("shows an empty state when there are no users", async () => {
    server.use(http.get(`*${API_BASE_PATH}/users`, () => HttpResponse.json({ items: [], next_cursor: null })));
    renderAccess(<UsersPage />);
    expect(await screen.findByText("Chưa có user")).toBeInTheDocument();
  });

  it("shows the error code and retries", async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(
      http.get(`*${API_BASE_PATH}/users`, () =>
        fail
          ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json({ items: [], next_cursor: null }),
      ),
    );
    renderAccess(<UsersPage />);
    expect(await screen.findByText("Đã xảy ra lỗi")).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Chưa có user")).toBeInTheDocument();
  });

  it("filters by search text", async () => {
    const user = userEvent.setup();
    renderAccess(<UsersPage />);
    await screen.findByRole("row", { name: /Nguyễn Linh/ });
    await user.type(screen.getByRole("searchbox"), "hoa.le");
    await waitFor(() => {
      expect(screen.queryByRole("row", { name: /Nguyễn Linh/ })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("row", { name: /Lê Hòa/ })).toBeInTheDocument();
    await user.clear(screen.getByRole("searchbox"));
    await user.type(screen.getByRole("searchbox"), "khong-co-ai");
    expect(await screen.findByText("Không có user khớp")).toBeInTheDocument();
  });
});

const failRoles = () =>
  http.get(`*${API_BASE_PATH}/roles`, () => HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 }));

describe("UsersPage: roles query states", () => {
  it("shows an error instead of raw role ids when the roles query fails, then retries", async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(
      http.get(`*${API_BASE_PATH}/roles`, () =>
        fail
          ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json({ items: backend.store().roles }),
      ),
    );
    renderAccess(<UsersPage />);
    expect(await screen.findByText("Đã xảy ra lỗi")).toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /Trần Minh/ })).not.toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    const row = await screen.findByRole("row", { name: /Trần Minh/ });
    expect(within(row).getByText("Operator")).toBeInTheDocument();
  });

  it("does not render the permission matrix or role choices when roles fail to load in the drawer", async () => {
    const user = userEvent.setup();
    renderAccess(<UsersPage />);
    await screen.findByRole("row", { name: /Trần Minh/ });
    server.use(failRoles());
    const dialog = await openUser(user, "Trần Minh");
    expect(await within(dialog).findByText("Đã xảy ra lỗi")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /creatives\.merge_split/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("combobox", { name: "Role" })).not.toBeInTheDocument();
  });

  it("shows an error for the role list in the create dialog when roles fail to load", async () => {
    const user = userEvent.setup();
    renderAccess(<UsersPage />);
    await screen.findByRole("row", { name: /Trần Minh/ });
    server.use(failRoles());
    await user.click(await screen.findByRole("button", { name: "Thêm user" }));
    const dialog = await screen.findByRole("dialog", { name: "Thêm user" });
    expect(await within(dialog).findByText("Đã xảy ra lỗi")).toBeInTheDocument();
    expect(within(dialog).queryByRole("combobox", { name: "Role" })).not.toBeInTheDocument();
  });
});

describe("UsersPage: permission matrix with grant and revoke", () => {
  it("shows role permissions as on and the rest as off", async () => {
    const user = userEvent.setup();
    renderAccess(<UsersPage />);
    const dialog = await openUser(user, "Trần Minh");
    expect(await within(dialog).findByRole("button", { name: "creatives.merge_split, theo role" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(dialog).getByRole("button", { name: "formulas.manage, không có" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("toggles grant and revoke, counts changes and saves after step-up", async () => {
    const user = userEvent.setup();
    renderAccess(<UsersPage />);
    const dialog = await openUser(user, "Trần Minh");
    await user.click(await within(dialog).findByRole("button", { name: "creatives.merge_split, theo role" }));
    await user.click(within(dialog).getByRole("button", { name: "fx.override, không có" }));
    expect(within(dialog).getByRole("button", { name: "creatives.merge_split, bớt riêng" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "fx.override, thêm riêng" })).toBeInTheDocument();
    expect(within(dialog).getByText(/2 thay đổi/)).toBeInTheDocument();

    const save = within(
      within(dialog).getByRole("heading", { name: "Ma trận quyền" }).closest("section") as HTMLElement,
    ).getByRole("button", { name: "Lưu" });
    await user.click(save);
    await confirmStepUp(user);

    await waitFor(() => {
      expect(backend.store().overrides.get("7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b02")).toEqual({
        grant: ["fx.override"],
        revoke: ["creatives.merge_split"],
      });
    });
    expect(await screen.findByText("Đã lưu user")).toBeInTheDocument();
    expect(backend.store().audit[0]?.action).toBe("PUT /api/v1/users/{id}/overrides");
  });

  it("counts only unsaved changes against the saved overrides", async () => {
    const user = userEvent.setup();
    backend.store().overrides.set("7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b02", { grant: ["fx.override"], revoke: [] });
    renderAccess(<UsersPage />);
    const dialog = await openUser(user, "Trần Minh");
    expect(await within(dialog).findByRole("button", { name: "fx.override, thêm riêng" })).toBeInTheDocument();
    expect(within(dialog).getByText(/1 quyền tùy chỉnh/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/thay đổi/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "formulas.manage, không có" }));
    expect(within(dialog).getByText(/1 thay đổi/)).toBeInTheDocument();
  });

  it("clears a pending change with the reset button and leaves the server untouched", async () => {
    const user = userEvent.setup();
    renderAccess(<UsersPage />);
    const dialog = await openUser(user, "Trần Minh");
    await user.click(await within(dialog).findByRole("button", { name: "fx.override, không có" }));
    await user.click(within(dialog).getByRole("button", { name: "Hoàn tác" }));
    expect(within(dialog).getByRole("button", { name: "fx.override, không có" })).toBeInTheDocument();
    expect(backend.store().overrides.size).toBe(0);
  });

  it("does not save when the step-up dialog is cancelled", async () => {
    const user = userEvent.setup();
    renderAccess(<UsersPage />);
    const dialog = await openUser(user, "Trần Minh");
    await user.click(await within(dialog).findByRole("button", { name: "fx.override, không có" }));
    await user.click(within(dialog).getAllByRole("button", { name: "Lưu" }).at(-1) as HTMLElement);
    const stepUp = await screen.findByRole("dialog", { name: "Xác thực lại" });
    await user.click(within(stepUp).getByRole("button", { name: "Hủy" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Xác thực lại" })).not.toBeInTheDocument();
    });
    expect(backend.store().overrides.size).toBe(0);
    expect(within(dialog).getByRole("button", { name: "fx.override, thêm riêng" })).toBeInTheDocument();
  });

  it("shows an inline error and keeps the dialog open when step-up credentials are wrong", async () => {
    const user = userEvent.setup();
    renderAccess(<UsersPage />);
    const dialog = await openUser(user, "Trần Minh");
    await user.click(await within(dialog).findByRole("button", { name: "fx.override, không có" }));
    await user.click(within(dialog).getAllByRole("button", { name: "Lưu" }).at(-1) as HTMLElement);
    await confirmStepUp(user, "wrong");
    expect(await screen.findByText("Mật khẩu hoặc mã 2FA không đúng")).toBeInTheDocument();
    expect(backend.store().overrides.size).toBe(0);
  });

  it("reports SELF_LOCKOUT from the server as a translated toast", async () => {
    const user = userEvent.setup();
    server.use(signedInAs({ permissions: ["users.view", "users.update"] }));
    const [me] = backend.store().users;
    if (me) me.role_ids = [ROLE_IDS.branchAdmin];
    renderAccess(<UsersPage />);
    const dialog = await openUser(user, "Nguyễn Linh");
    await user.click(await within(dialog).findByRole("button", { name: "users.update, theo role" }));
    await user.click(within(dialog).getAllByRole("button", { name: "Lưu" }).at(-1) as HTMLElement);
    await confirmStepUp(user);
    expect(await screen.findByText("Không thể tự bỏ quyền users.update của chính mình")).toBeInTheDocument();
  });
});

describe("UsersPage: app scope, profile and creation", () => {
  it("saves an App Scope restricted to the selected apps", async () => {
    const user = userEvent.setup();
    renderAccess(<UsersPage />);
    const dialog = await openUser(user, "Phạm An");
    await user.click(await within(dialog).findByRole("radio", { name: "Chọn App" }));
    await user.click(await within(dialog).findByRole("checkbox", { name: "Sort Master 3D" }));
    const scope = within(dialog).getByRole("heading", { name: "App Scope" }).closest("section") as HTMLElement;
    await user.click(within(scope).getByRole("button", { name: "Lưu" }));
    await confirmStepUp(user);
    await waitFor(() => {
      expect(backend.store().users[3]?.app_scope).toEqual({
        all: false,
        app_ids: ["7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b12"],
      });
    });
  });

  it("creates a user after validating the form and confirming step-up", async () => {
    const user = userEvent.setup();
    renderAccess(<UsersPage />);
    await user.click(await screen.findByRole("button", { name: "Thêm user" }));
    const dialog = await screen.findByRole("dialog", { name: "Thêm user" });
    await user.click(await within(dialog).findByRole("button", { name: "Tạo" }));
    expect(within(dialog).getByText("Email chưa hợp lệ")).toBeInTheDocument();
    expect(within(dialog).getByText("Nhập tên")).toBeInTheDocument();
    expect(within(dialog).getByText("Chọn role", { selector: "p" })).toBeInTheDocument();
    expect(backend.store().users).toHaveLength(6);

    await user.type(within(dialog).getByLabelText("Email"), "new.user@lutech.vn");
    await user.type(within(dialog).getByLabelText("Tên hiển thị"), "Người Mới");
    await user.type(within(dialog).getByLabelText("Mật khẩu tạm"), "a-long-enough-pass");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Role" }), "viewer");
    await user.click(within(dialog).getByRole("button", { name: "Tạo" }));
    await confirmStepUp(user);

    await waitFor(() => {
      expect(backend.store().users).toHaveLength(7);
    });
    expect(backend.store().users[6]?.role_ids).toEqual(["5a1d0c10-0000-4000-8000-000000000003"]);
    expect(await screen.findByRole("row", { name: /Người Mới/ })).toBeInTheDocument();
  });

  it("asks for a TOTP code instead of a password when the user has 2FA enabled", async () => {
    const user = userEvent.setup();
    server.use(
      signedInAs({
        permissions: ["users.view", "users.update", "fx.override"],
        two_factor_enabled: true,
        two_factor_required: true,
      }),
    );
    renderAccess(<UsersPage />);
    const dialog = await openUser(user, "Trần Minh");
    await user.click(await within(dialog).findByRole("button", { name: "fx.override, không có" }));
    await user.click(within(dialog).getAllByRole("button", { name: "Lưu" }).at(-1) as HTMLElement);
    const stepUp = await screen.findByRole("dialog", { name: "Xác thực lại" });
    expect(await within(stepUp).findByLabelText("Mã 2FA")).toBeInTheDocument();
  });
});

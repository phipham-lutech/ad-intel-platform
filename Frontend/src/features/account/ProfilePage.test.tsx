import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { MOCK_PASSWORD, setMockUser } from "../auth/mocks/handlers";
import { mountApp, startAuthServer } from "../auth/test-helpers";

startAuthServer();

const NEW_PASSWORD = "a-much-longer-new-password";

const openProfile = async () => {
  mountApp("/profile");
  await screen.findByRole("heading", { level: 1, name: "Hồ sơ của tôi" });
  return screen.findByRole("region", { name: "Đổi mật khẩu" });
};

const fill = async (panel: HTMLElement, current: string, next: string, confirm: string) => {
  const user = userEvent.setup();
  if (current) await user.type(within(panel).getByLabelText("Mật khẩu hiện tại"), current);
  if (next) await user.type(within(panel).getByLabelText("Mật khẩu mới"), next);
  if (confirm) await user.type(within(panel).getByLabelText("Nhập lại mật khẩu mới"), confirm);
  await user.click(within(panel).getByRole("button", { name: "Đổi mật khẩu" }));
};

describe("ProfilePage", () => {
  it("summarises the signed-in account", async () => {
    await openProfile();
    const summary = screen.getByRole("region", { name: "Thông tin tài khoản" });
    expect(within(summary).getByText("minh.tran@lutech.vn")).toBeInTheDocument();
    expect(within(summary).getByText("Tất cả App")).toBeInTheDocument();
    expect(within(summary).getByText("5 quyền")).toBeInTheDocument();
    const twoFactor = screen.getByRole("region", { name: "Xác thực 2 bước (2FA)" });
    expect(within(twoFactor).getByRole("link", { name: "Bật 2FA" })).toHaveAttribute("href", "/account/2fa");
  });

  it("offers to manage 2FA once it is on", async () => {
    setMockUser({ two_factor_enabled: true });
    await openProfile();
    const twoFactor = screen.getByRole("region", { name: "Xác thực 2 bước (2FA)" });
    expect(within(twoFactor).getByRole("status")).toHaveTextContent("Đang bật");
    expect(within(twoFactor).getByRole("link", { name: "Quản lý 2FA" })).toBeInTheDocument();
  });

  it("validates the password form before calling the API", async () => {
    const panel = await openProfile();
    await fill(panel, "", "short", "other");
    expect(within(panel).getByText("Nhập mật khẩu hiện tại")).toBeInTheDocument();
    expect(within(panel).getByText("Mật khẩu mới cần tối thiểu 12 ký tự")).toBeInTheDocument();
    expect(within(panel).getByText("Mật khẩu nhập lại chưa khớp")).toBeInTheDocument();
  });

  it("flags a wrong current password on its field", async () => {
    const panel = await openProfile();
    await fill(panel, "not-the-password", NEW_PASSWORD, NEW_PASSWORD);
    expect(await within(panel).findByText("Mật khẩu hiện tại chưa đúng")).toBeInTheDocument();
    expect(within(panel).getByLabelText("Mật khẩu hiện tại")).toHaveAttribute("aria-invalid", "true");
  });

  it("changes the password, clears the form and confirms", async () => {
    const panel = await openProfile();
    await fill(panel, MOCK_PASSWORD, NEW_PASSWORD, NEW_PASSWORD);
    expect(await screen.findByText("Đã đổi mật khẩu")).toBeInTheDocument();
    expect(within(panel).getByLabelText("Mật khẩu hiện tại")).toHaveValue("");
    expect(within(panel).getByLabelText("Mật khẩu mới")).toHaveValue("");
  });
});

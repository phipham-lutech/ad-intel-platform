import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { MOCK_PASSWORD, setMockUser } from "../auth/mocks/handlers";
import { mountApp, startAuthServer } from "../auth/test-helpers";

const server = startAuthServer();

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
    expect(within(summary).queryByText(/2 bước|2FA/)).not.toBeInTheDocument();
  });

  it("groups 2FA and the password form under security", async () => {
    await openProfile();
    const security = screen.getByRole("region", { name: "Bảo mật" });
    const twoFactor = within(security).getByRole("region", { name: "Xác thực 2 bước (2FA)" });
    expect(within(twoFactor).getByRole("status")).toHaveTextContent("Chưa bật");
    expect(within(twoFactor).getByRole("link", { name: "Bật 2FA" })).toHaveAttribute("href", "/account/2fa");
    expect(within(security).getByRole("region", { name: "Đổi mật khẩu" })).toBeInTheDocument();
  });

  it("offers to manage 2FA once it is on", async () => {
    setMockUser({ two_factor_enabled: true });
    await openProfile();
    const twoFactor = screen.getByRole("region", { name: "Xác thực 2 bước (2FA)" });
    expect(within(twoFactor).getByRole("status")).toHaveTextContent("Đang bật");
    expect(within(twoFactor).getByRole("link", { name: "Quản lý 2FA" })).toBeInTheDocument();
  });

  it("saves the picked avatar at once and shows it in the header", async () => {
    await openProfile();
    const user = userEvent.setup();
    const panel = screen.getByRole("region", { name: "Ảnh đại diện" });
    const menu = screen.getByRole("button", { name: "Menu tài khoản" });
    expect(within(panel).getByRole("button", { name: "Dùng chữ viết tắt" })).toHaveAttribute("aria-pressed", "true");
    expect(menu).toHaveTextContent("TM");

    await user.click(within(panel).getByRole("tab", { name: "Động vật" }));
    await user.click(within(panel).getByRole("button", { name: "Cáo" }));
    await waitFor(() => {
      expect(within(panel).getByRole("button", { name: "Cáo" })).toHaveAttribute("aria-pressed", "true");
    });
    expect(menu.querySelector("img")).toHaveAttribute("src", expect.stringContaining("fox"));

    await user.click(within(panel).getByRole("button", { name: "Dùng chữ viết tắt" }));
    await waitFor(() => {
      expect(menu).toHaveTextContent("TM");
    });
  });

  it("opens on the theme of the current avatar", async () => {
    setMockUser({ avatar: "sport-golf" });
    await openProfile();
    expect(screen.getByRole("tab", { name: "Thể thao" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Golf" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the current avatar and reports the error when saving fails", async () => {
    server.use(
      http.put("*/api/v1/auth/avatar", () => HttpResponse.json({ code: "UNKNOWN", params: {} }, { status: 500 })),
    );
    await openProfile();
    await userEvent.setup().click(screen.getByRole("button", { name: "Cà phê" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cà phê" })).toHaveAttribute("aria-pressed", "false");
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

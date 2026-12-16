import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mountApp, startAuthServer } from "../auth/test-helpers";

const server = startAuthServer();

const openMenu = async () => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Menu tài khoản" }));
  return user;
};

describe("AccountMenu", () => {
  it("shows who is signed in with links to the profile and 2FA", async () => {
    mountApp("/");
    await openMenu();
    const menu = await screen.findByRole("menu");
    expect(menu).toHaveTextContent("Trần Minh");
    expect(menu).toHaveTextContent("minh.tran@lutech.vn");
    expect(screen.getByRole("menuitem", { name: "Hồ sơ của tôi" })).toHaveAttribute("href", "/profile");
    expect(screen.getByRole("menuitem", { name: "Xác thực 2 bước (2FA)" })).toHaveAttribute("href", "/account/2fa");
  });

  it("signs out and returns to the login page", async () => {
    const router = mountApp("/campaigns");
    const user = await openMenu();
    await user.click(await screen.findByRole("menuitem", { name: "Đăng xuất" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/login");
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Đăng nhập" })).toBeInTheDocument();
  });

  it("stays signed in and reports the error when logout fails", async () => {
    server.use(
      http.post("*/api/v1/auth/logout", () => HttpResponse.json({ code: "UNKNOWN", params: {} }, { status: 500 })),
    );
    const router = mountApp("/");
    const user = await openMenu();
    await user.click(await screen.findByRole("menuitem", { name: "Đăng xuất" }));
    expect(await screen.findByText("Đã xảy ra lỗi, thử lại sau")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
  });
});

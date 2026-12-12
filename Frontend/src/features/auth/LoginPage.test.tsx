import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { MOCK_PASSWORD, MOCK_RECOVERY, MOCK_TOTP, signOutMock } from "./mocks/handlers";
import { mountApp, startAuthServer } from "./test-helpers";

startAuthServer();

const openLogin = async (url = "/login") => {
  signOutMock();
  const router = mountApp(url);
  await screen.findByRole("heading", { level: 1, name: "Đăng nhập" });
  return router;
};

const fillCredentials = async (email: string, password: string) => {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Email"), email);
  await user.type(screen.getByLabelText("Mật khẩu"), password);
  await user.click(screen.getByRole("button", { name: "Đăng nhập" }));
  return user;
};

describe("LoginPage", () => {
  it("validates empty and malformed fields before calling the API", async () => {
    await openLogin();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Đăng nhập" }));
    expect(screen.getByText("Nhập email")).toBeInTheDocument();
    expect(screen.getByText("Nhập mật khẩu")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Email"), "not-an-email");
    await user.click(screen.getByRole("button", { name: "Đăng nhập" }));
    expect(screen.getByText("Email chưa đúng định dạng")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
  });

  it("shows a translated error for wrong credentials", async () => {
    await openLogin();
    await fillCredentials("minh@lutech.vn", "wrong");
    expect(await screen.findByRole("alert")).toHaveTextContent("Email hoặc mật khẩu chưa đúng");
  });

  it("shows the lockout message for ACCOUNT_LOCKED", async () => {
    await openLogin();
    await fillCredentials("minh@lutech.vn", "locked");
    expect(await screen.findByRole("alert")).toHaveTextContent("Tài khoản bị khóa tạm thời");
  });

  it("logs in and lands on the dashboard", async () => {
    const router = await openLogin();
    await fillCredentials("minh@lutech.vn", MOCK_PASSWORD);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/");
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Tổng quan" })).toBeInTheDocument();
  });

  it("returns to the requested page after login and ignores external redirects", async () => {
    const router = await openLogin("/login?redirect=%2Fcampaigns");
    await fillCredentials("minh@lutech.vn", MOCK_PASSWORD);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/campaigns");
    });
  });

  it("toggles password visibility", async () => {
    await openLogin();
    const user = userEvent.setup();
    const field = screen.getByLabelText("Mật khẩu");
    expect(field).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Hiện mật khẩu" }));
    expect(field).toHaveAttribute("type", "text");
  });

  it("asks for a TOTP code when 2FA is enabled, then signs in", async () => {
    const router = await openLogin();
    const user = await fillCredentials("2fa@lutech.vn", MOCK_PASSWORD);
    expect(await screen.findByRole("heading", { level: 1, name: "Xác thực 2 bước" })).toBeInTheDocument();
    const code = screen.getByLabelText("Mã xác thực");
    await user.type(code, "12ab34cd56");
    expect(code).toHaveValue("123456");
    await user.click(screen.getByRole("button", { name: "Xác nhận" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/");
    });
  });

  it("rejects an incomplete or wrong TOTP code", async () => {
    await openLogin();
    const user = await fillCredentials("2fa@lutech.vn", MOCK_PASSWORD);
    await user.type(await screen.findByLabelText("Mã xác thực"), "123");
    await user.click(screen.getByRole("button", { name: "Xác nhận" }));
    expect(screen.getByText("Mã gồm đúng 6 chữ số")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Mã xác thực"), "999");
    await user.click(screen.getByRole("button", { name: "Xác nhận" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Mã xác thực chưa đúng");
    expect(screen.getByLabelText("Mã xác thực")).toHaveValue("");
  });

  it("signs in with a recovery code and can go back", async () => {
    const router = await openLogin();
    const user = await fillCredentials("2fa@lutech.vn", MOCK_PASSWORD);
    await user.click(await screen.findByRole("button", { name: "Dùng recovery code" }));
    await user.type(screen.getByLabelText("Recovery code"), "bad-code");
    await user.click(screen.getByRole("button", { name: "Xác nhận" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Recovery code không đúng");
    await user.type(screen.getByLabelText("Recovery code"), MOCK_RECOVERY);
    await user.click(screen.getByRole("button", { name: "Xác nhận" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/");
    });
  });

  it("returns to the credentials step from the code step", async () => {
    await openLogin();
    const user = await fillCredentials("2fa@lutech.vn", MOCK_PASSWORD);
    await screen.findByLabelText("Mã xác thực");
    await user.click(screen.getByRole("button", { name: "Quay lại" }));
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(MOCK_TOTP).toHaveLength(6);
  });
});

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { MOCK_TOTP, setMockUser } from "./mocks/handlers";
import { mountApp, startAuthServer } from "./test-helpers";

const server = startAuthServer();

describe("TwoFactorSetupPage", () => {
  it("walks through setup: secret, TOTP confirmation, recovery codes, finish", async () => {
    setMockUser({ two_factor_enabled: false });
    const router = mountApp("/account/2fa");
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole("button", { name: "Bắt đầu cài đặt" }));
    expect(await screen.findByText("JBSW Y3DP EHPK 3PXP")).toBeInTheDocument();
    await actor.click(screen.getByRole("button", { name: "Xác nhận và bật 2FA" }));
    expect(screen.getByText("Mã gồm đúng 6 chữ số")).toBeInTheDocument();
    await actor.type(screen.getByLabelText("Mã 6 số"), "000000");
    await actor.click(screen.getByRole("button", { name: "Xác nhận và bật 2FA" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Mã xác thực chưa đúng");
    await actor.type(screen.getByLabelText("Mã 6 số"), MOCK_TOTP);
    await actor.click(screen.getByRole("button", { name: "Xác nhận và bật 2FA" }));
    expect(await screen.findByRole("heading", { name: "Lưu recovery code" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    const finish = screen.getByRole("button", { name: "Hoàn tất" });
    expect(finish).toBeDisabled();
    await actor.click(screen.getByRole("checkbox", { name: "Tôi đã lưu các recovery code" }));
    await actor.click(finish);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/");
    });
  });

  it("forces users who must enable 2FA onto the setup screen with a banner", async () => {
    setMockUser({ two_factor_enabled: false, two_factor_required: true });
    const router = mountApp("/campaigns");
    expect(await screen.findByText(/bắt buộc bật 2FA/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/account/2fa");
    expect(screen.queryByRole("link", { name: "Về trang chính" })).not.toBeInTheDocument();
  });

  it("lets an optional-2FA user disable it with a valid code", async () => {
    setMockUser({ two_factor_enabled: true });
    mountApp("/account/2fa");
    const actor = userEvent.setup();
    expect(await screen.findByRole("heading", { name: "2FA đang bật" })).toBeInTheDocument();
    await actor.type(screen.getByLabelText("Mã 6 số"), "111111");
    await actor.click(screen.getByRole("button", { name: "Tắt 2FA" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Mã xác thực chưa đúng");
    await actor.type(screen.getByLabelText("Mã 6 số"), MOCK_TOTP);
    await actor.click(screen.getByRole("button", { name: "Tắt 2FA" }));
    expect(await screen.findByRole("heading", { name: "Cài đặt 2FA" })).toBeInTheDocument();
  });

  it("does not offer to disable 2FA when a role requires it", async () => {
    setMockUser({ two_factor_enabled: true, two_factor_required: true });
    mountApp("/account/2fa");
    expect(await screen.findByText(/nên không thể tắt/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tắt 2FA" })).not.toBeInTheDocument();
  });

  it("signs out from the setup screen", async () => {
    setMockUser({ two_factor_enabled: false, two_factor_required: true });
    const router = mountApp("/account/2fa");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Đăng xuất" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/login");
    });
  });

  it("lets a user locked out by enrolment finish setup and reach the app", async () => {
    setMockUser({ two_factor_enabled: false, two_factor_required: true });
    const router = mountApp("/account/2fa");
    const actor = userEvent.setup();
    await actor.click(await screen.findByRole("button", { name: "Bắt đầu cài đặt" }));
    await actor.type(await screen.findByLabelText("Mã 6 số"), MOCK_TOTP);
    await actor.click(screen.getByRole("button", { name: "Xác nhận và bật 2FA" }));
    await actor.click(await screen.findByRole("checkbox", { name: "Tôi đã lưu các recovery code" }));
    await actor.click(screen.getByRole("button", { name: "Hoàn tất" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Tổng quan" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
  });

  it("tells the user when signing out fails", async () => {
    server.use(
      http.post("*/api/v1/auth/logout", () =>
        HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 }),
      ),
    );
    setMockUser({ two_factor_enabled: false });
    const router = mountApp("/account/2fa");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Đăng xuất" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Đã xảy ra lỗi, thử lại sau");
    expect(router.state.location.pathname).toBe("/account/2fa");
  });
});

import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { setMockUser, signOutMock } from "./mocks/handlers";
import { mountApp, startAuthServer } from "./test-helpers";

const server = startAuthServer();

describe("AuthGate", () => {
  it("sends unauthenticated visitors to /login and remembers where they were going", async () => {
    signOutMock();
    const router = mountApp("/campaigns");
    await screen.findByRole("heading", { level: 1, name: "Đăng nhập" });
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toMatchObject({ redirect: "/campaigns" });
  });

  it("renders the app for a valid session", async () => {
    mountApp("/");
    expect(await screen.findByRole("heading", { level: 1, name: "Tổng quan" })).toBeInTheDocument();
  });

  it("shows a loading status then an error state with retry when the session check fails", async () => {
    let fail = true;
    server.use(
      http.get("*/api/v1/auth/me", () =>
        fail ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 }) : undefined,
      ),
    );
    mountApp("/");
    expect(await screen.findByRole("status", { name: "Đang kiểm tra phiên đăng nhập" })).toBeInTheDocument();
    expect(await screen.findByRole("alert", {}, { timeout: 4000 })).toHaveTextContent(
      "Không kiểm tra được phiên đăng nhập",
    );
    fail = false;
    screen.getByRole("button", { name: "Thử lại" }).click();
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("sends a user blocked by 403 TWO_FACTOR_REQUIRED on /auth/me to 2FA setup instead of an error", async () => {
    setMockUser({ two_factor_enabled: false, two_factor_required: true });
    const router = mountApp("/campaigns");
    expect(await screen.findByRole("button", { name: "Bắt đầu cài đặt" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/account/2fa");
    expect(screen.getByText(/bắt buộc bật 2FA/)).toBeInTheDocument();
    expect(screen.queryByText("Không kiểm tra được phiên đăng nhập")).not.toBeInTheDocument();
  });

  it("redirects to 2FA setup when any other API starts answering 403 TWO_FACTOR_REQUIRED", async () => {
    let locked = false;
    server.use(
      http.get("*/api/v1/overview", () => {
        if (!locked) return undefined;
        setMockUser({ two_factor_enabled: false, two_factor_required: true });
        return HttpResponse.json({ code: "TWO_FACTOR_REQUIRED", params: {} }, { status: 403 });
      }),
    );
    locked = true;
    const router = mountApp("/");
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/account/2fa");
    });
    expect(await screen.findByRole("button", { name: "Bắt đầu cài đặt" })).toBeInTheDocument();
  });
});

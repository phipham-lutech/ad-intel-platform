import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { signOutMock } from "./mocks/handlers";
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
});

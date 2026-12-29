import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { API_BASE_PATH } from "../../../api/client";
import { installAccessServer } from "../access/server";
import { confirmStepUp } from "../access/stepUpFlow.test-support";
import { renderAccess } from "../access/test-utils";

import { SecurityPage } from "./SecurityPage";

const backend = installAccessServer();

describe("SecurityPage", () => {
  it("shows a loading state then the current settings and the roles that force 2FA", async () => {
    renderAccess(<SecurityPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Đang tải");
    expect(await screen.findByLabelText("Session idle (phút)")).toHaveValue("720");
    expect(screen.getByLabelText("Số lần sai tối đa")).toHaveValue("5");
    expect(screen.getByRole("switch", { name: "Bắt buộc 2FA cho mọi user" })).not.toBeChecked();
    expect(await screen.findByText("System Admin")).toBeInTheDocument();
  });

  it("keeps save disabled until something changes, and blocks invalid numbers", async () => {
    const user = userEvent.setup();
    renderAccess(<SecurityPage />);
    const save = await screen.findByRole("button", { name: "Lưu" });
    expect(save).toBeDisabled();
    const attempts = screen.getByLabelText("Số lần sai tối đa");
    await user.clear(attempts);
    await user.type(attempts, "0");
    expect(screen.getByText("Nhập số nguyên ≥ 1")).toBeInTheDocument();
    expect(save).toBeDisabled();
  });

  it("saves the 2FA flag and lockout values after step-up", async () => {
    const user = userEvent.setup();
    renderAccess(<SecurityPage />);
    await user.click(await screen.findByRole("switch", { name: "Bắt buộc 2FA cho mọi user" }));
    const attempts = screen.getByLabelText("Số lần sai tối đa");
    await user.clear(attempts);
    await user.type(attempts, "3");
    await user.click(screen.getByRole("button", { name: "Lưu" }));
    await confirmStepUp(user);
    await waitFor(() => {
      expect(backend.store().security).toEqual({
        require_2fa_all: true,
        session_idle_minutes: 720,
        lockout_attempts: 3,
        lockout_minutes: 15,
      });
    });
    expect(await screen.findByText("Đã lưu cài đặt bảo mật")).toBeInTheDocument();
    expect(backend.store().audit[0]?.permission).toBe("security.manage");
  });

  it("shows an error state with retry when settings fail to load", async () => {
    const user = userEvent.setup();
    let calls = 0;
    backend.server.use(
      http.get(`*${API_BASE_PATH}/settings/security`, () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json({
              require_2fa_all: true,
              session_idle_minutes: 60,
              lockout_attempts: 5,
              lockout_minutes: 15,
            });
      }),
    );
    renderAccess(<SecurityPage />);
    expect(await screen.findByText("INTERNAL_ERROR")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByLabelText("Session idle (phút)")).toHaveValue("60");
  });

  it("shows an error with retry for the 2FA roles line instead of 'none' when roles fail", async () => {
    const user = userEvent.setup();
    let fail = true;
    backend.server.use(
      http.get(`*${API_BASE_PATH}/roles`, () =>
        fail
          ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json({ items: backend.store().roles }),
      ),
    );
    renderAccess(<SecurityPage />);
    expect(await screen.findByText("Đã xảy ra lỗi")).toBeInTheDocument();
    expect(screen.getByLabelText("Session idle (phút)")).toHaveValue("720");
    expect(screen.queryByText("Không có")).not.toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("System Admin")).toBeInTheDocument();
  });
});

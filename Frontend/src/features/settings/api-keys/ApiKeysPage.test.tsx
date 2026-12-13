import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { API_BASE_PATH } from "../../../api/client";
import { installAccessServer } from "../access/server";
import { confirmStepUp } from "../access/stepUpFlow.test-support";
import { renderAccess } from "../access/test-utils";

import { ApiKeysPage } from "./ApiKeysPage";

const backend = installAccessServer();

describe("ApiKeysPage", () => {
  it("lists keys by prefix without ever showing a secret, and only active keys can be revoked", async () => {
    renderAccess(<ApiKeysPage />);
    const active = await screen.findByRole("row", { name: /Finance cost sync/ });
    expect(within(active).getByText("aik_7f3a")).toBeInTheDocument();
    expect(within(active).getByRole("button", { name: "Thu hồi Finance cost sync" })).toBeInTheDocument();
    const revoked = screen.getByRole("row", { name: /Legacy BI export/ });
    expect(within(revoked).queryByRole("button")).not.toBeInTheDocument();
    expect(within(revoked).getByText("revoked")).toBeInTheDocument();
  });

  it("shows the empty state and the error state", async () => {
    backend.store().apiKeys = [];
    renderAccess(<ApiKeysPage />);
    expect(await screen.findByText("Chưa có API key")).toBeInTheDocument();
  });

  it("shows an error state with retry", async () => {
    const user = userEvent.setup();
    let calls = 0;
    backend.server.use(
      http.get(`*${API_BASE_PATH}/api-keys`, () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json({ items: [] });
      }),
    );
    renderAccess(<ApiKeysPage />);
    await user.click(await screen.findByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Chưa có API key")).toBeInTheDocument();
  });

  it("creates a key after step-up and shows the secret exactly once", async () => {
    const user = userEvent.setup();
    renderAccess(<ApiKeysPage />);
    await user.click(await screen.findByRole("button", { name: "Tạo key" }));
    const form = await screen.findByRole("dialog", { name: "Tạo API key" });
    await user.click(within(form).getByRole("button", { name: "Tạo" }));
    expect(within(form).getByText("Nhập tên")).toBeInTheDocument();
    await user.type(within(form).getByLabelText("Tên"), "BI nightly");
    await user.click(within(form).getByRole("button", { name: "Tạo" }));
    await confirmStepUp(user);

    const secretDialog = await screen.findByRole("dialog", { name: "API key mới" });
    expect(within(secretDialog).getByText(/^aik_[0-9a-z]+\.9d2c4b1e8f7a6b5c$/)).toBeInTheDocument();
    expect(within(secretDialog).getByText("Chỉ hiển thị một lần. Lưu lại ngay.")).toBeInTheDocument();
    await user.click(within(secretDialog).getAllByRole("button", { name: "Đóng" }).at(-1) as HTMLElement);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "API key mới" })).not.toBeInTheDocument();
    });
    expect(screen.queryByText(/9d2c4b1e8f7a6b5c/)).not.toBeInTheDocument();
    expect(await screen.findByRole("row", { name: /BI nightly/ })).toBeInTheDocument();
    expect(JSON.stringify(backend.store().apiKeys)).not.toContain("9d2c4b1e8f7a6b5c");
  });

  it("revokes only after the confirmation and step-up", async () => {
    const user = userEvent.setup();
    renderAccess(<ApiKeysPage />);
    await user.click(await screen.findByRole("button", { name: "Thu hồi Finance cost sync" }));
    const confirm = await screen.findByRole("dialog", { name: "Thu hồi key Finance cost sync" });
    expect(backend.store().apiKeys[0]?.revoked_at).toBeNull();
    await user.click(within(confirm).getByRole("button", { name: "Thu hồi" }));
    await confirmStepUp(user);
    await waitFor(() => {
      expect(backend.store().apiKeys[0]?.revoked_at).not.toBeNull();
    });
    expect(await screen.findByText("Đã thu hồi key")).toBeInTheDocument();
  });
});

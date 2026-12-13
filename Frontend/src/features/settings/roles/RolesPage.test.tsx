import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { API_BASE_PATH } from "../../../api/client";
import { installAccessServer } from "../access/server";
import { confirmStepUp } from "../access/stepUpFlow.test-support";
import { renderAccess } from "../access/test-utils";

import { RolesPage } from "./RolesPage";

const backend = installAccessServer();

describe("RolesPage", () => {
  it("lists roles with user count, permission count and 2FA flag", async () => {
    renderAccess(<RolesPage />);
    const row = await screen.findByRole("row", { name: /admin/ });
    expect(within(row).getByText("Bật")).toBeInTheDocument();
    expect(within(await screen.findByRole("row", { name: /viewer/ })).getByText("Tắt")).toBeInTheDocument();
  });

  it("shows the empty state when there are no roles", async () => {
    backend.store().roles = [];
    renderAccess(<RolesPage />);
    expect(await screen.findByText("Chưa có role")).toBeInTheDocument();
  });

  it("edits a role matrix, toggles require_2fa and saves after step-up", async () => {
    const user = userEvent.setup();
    renderAccess(<RolesPage />);
    await user.click(await screen.findByRole("row", { name: /viewer/ }));
    const drawer = await screen.findByRole("dialog");
    await user.click(await within(drawer).findByRole("button", { name: "insights.review, không có" }));
    await user.click(within(drawer).getByRole("button", { name: "overview.view, theo role" }));
    await user.click(within(drawer).getByRole("checkbox", { name: "Bắt buộc 2FA" }));
    await user.click(within(drawer).getByRole("button", { name: "Lưu" }));
    await confirmStepUp(user);
    await waitFor(() => {
      const viewer = backend.store().roles.find((role) => role.name === "viewer");
      expect(viewer?.require_2fa).toBe(true);
      expect(viewer?.permissions).toContain("insights.review");
      expect(viewer?.permissions).not.toContain("overview.view");
    });
  });

  it("creates a role and rejects an empty name", async () => {
    const user = userEvent.setup();
    renderAccess(<RolesPage />);
    await user.click(await screen.findByRole("button", { name: "Thêm role" }));
    const drawer = await screen.findByRole("dialog");
    await user.click(await within(drawer).findByRole("button", { name: "fx.view, không có" }));
    await user.click(within(drawer).getByRole("button", { name: "Lưu" }));
    expect(within(drawer).getByText("Nhập tên role")).toBeInTheDocument();
    expect(backend.store().roles).toHaveLength(3);
    await user.type(within(drawer).getByLabelText("Tên role"), "finance");
    await user.click(within(drawer).getByRole("button", { name: "Lưu" }));
    await confirmStepUp(user);
    await waitFor(() => {
      expect(backend.store().roles.map((role) => role.name)).toContain("finance");
    });
    expect(backend.store().roles.at(-1)?.permissions).toEqual(["fx.view"]);
  });

  it("surfaces a load failure with a retry", async () => {
    const user = userEvent.setup();
    let calls = 0;
    backend.server.use(
      http.get(`*${API_BASE_PATH}/roles`, () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json({ items: [] });
      }),
    );
    renderAccess(<RolesPage />);
    await user.click(await screen.findByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Chưa có role")).toBeInTheDocument();
  });
});

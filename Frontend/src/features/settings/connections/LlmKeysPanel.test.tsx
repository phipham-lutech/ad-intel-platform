import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { confirmStepUp, mountSettings, setupSettingsServer, SLOW_QUERY_MS } from "../mocks/test-support";

const harness = setupSettingsServer();
const TABLE = "Danh sách key AI trong kho dùng chung";

type User = ReturnType<typeof userEvent.setup>;

const openAddDrawer = async (user: User) => {
  await user.click(await screen.findByRole("button", { name: "Thêm key" }));
  return screen.findByRole("dialog", { name: "Thêm key AI" });
};

const rowOf = async (name: string) => {
  const table = await screen.findByRole("table", { name: TABLE });
  return within(table).findByRole("row", { name: new RegExp(name) });
};

describe("settings AI key pool", () => {
  it("lists keys with the last four characters, status, reason and daily usage, never the secret", async () => {
    await mountSettings("/settings/connections");
    const table = await screen.findByRole("table", { name: TABLE });
    expect(within(table).getByText("Gemini chính")).toBeInTheDocument();
    expect(within(table).getByText("••••a1b2")).toBeInTheDocument();
    expect(within(table).getByText("Đang dùng")).toBeInTheDocument();
    expect(within(table).getByText("Đang nghỉ")).toBeInTheDocument();
    expect(within(table).getByText(/Hết hạn mức theo phút/)).toBeInTheDocument();
    expect(within(table).getByText("Nhà cung cấp từ chối key")).toBeInTheDocument();
    expect(within(table).getByText("Đã tắt")).toBeInTheDocument();
    expect(within(table).getByText(/^412 \/ 1[.,]500$/)).toBeInTheDocument();
  });

  it("shows an error state with retry when the pool cannot be loaded", async () => {
    harness.server.use(
      http.get("*/api/v1/llm-keys", () => HttpResponse.json({ code: "BOOM", params: {} }, { status: 500 })),
    );
    await mountSettings("/settings/connections");
    const alert = await screen.findByRole("alert", {}, { timeout: SLOW_QUERY_MS });
    expect(within(alert).getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  it("shows an empty state that points to adding the first key", async () => {
    harness.server.use(http.get("*/api/v1/llm-keys", () => HttpResponse.json({ items: [] })));
    await mountSettings("/settings/connections");
    expect(await screen.findByText("Kho key AI đang trống")).toBeInTheDocument();
  });

  it("validates the label, the secret and the limits before calling the API", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const drawer = await openAddDrawer(user);
    await user.type(within(drawer).getByLabelText("Lượt gọi mỗi ngày"), "abc");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và thêm" }));
    expect(within(drawer).getByText("Nhập tên gợi nhớ")).toBeInTheDocument();
    expect(within(drawer).getByText("Bắt buộc nhập")).toBeInTheDocument();
    expect(within(drawer).getByText("Nhập số nguyên lớn hơn 0")).toBeInTheDocument();
  });

  it("asks for step-up, adds the key to the pool and shows only its last four characters", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const drawer = await openAddDrawer(user);
    await user.type(within(drawer).getByLabelText("Tên gợi nhớ"), "Gemini nhóm data");
    await user.type(within(drawer).getByLabelText("Gemini API key"), "AIza-secret-wxyz");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và thêm" }));

    await confirmStepUp(user);

    expect(await screen.findByText("Đã thêm key vào kho")).toBeInTheDocument();
    const row = await rowOf("Gemini nhóm data");
    expect(within(row).getByText("••••wxyz")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("AIza-secret");
  });

  it("keeps the form open and names the problem when the provider rejects the key", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const drawer = await openAddDrawer(user);
    await user.type(within(drawer).getByLabelText("Tên gợi nhớ"), "Gemini hỏng");
    await user.type(within(drawer).getByLabelText("Gemini API key"), "invalid-key");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và thêm" }));
    await confirmStepUp(user);
    expect(await within(drawer).findByRole("alert")).toHaveTextContent("Nền tảng từ chối credential này");
    expect(document.body).not.toHaveTextContent("Gemini hỏng ••••");
  });

  it("explains a duplicate label within the same provider", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    const drawer = await openAddDrawer(user);
    await user.type(within(drawer).getByLabelText("Tên gợi nhớ"), "Gemini chính");
    await user.type(within(drawer).getByLabelText("Gemini API key"), "AIza-another");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và thêm" }));
    await confirmStepUp(user);
    expect(await within(drawer).findByRole("alert")).toHaveTextContent("Đã có key cùng nhà cung cấp dùng tên này");
  });

  it("turns a key off and on again", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("button", { name: "Tắt Gemini chính" }));
    expect(await screen.findByText("Đã tắt key")).toBeInTheDocument();
    const row = await rowOf("Gemini chính");
    expect(await within(row).findByText("Đã tắt")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Bật Gemini chính" }));
    await waitFor(() => {
      expect(within(row).getByText("Đang dùng")).toBeInTheDocument();
    });
  });

  it("reports a failed key check with the reason, without exposing provider text", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("button", { name: "Kiểm tra OpenAI thử nghiệm" }));
    expect(await screen.findByText("Kiểm tra không đạt: Nhà cung cấp từ chối key")).toBeInTheDocument();
  });

  it("does not call a working key fine when the check could not reach the provider", async () => {
    const user = userEvent.setup();
    harness.server.use(
      http.post("*/api/v1/llm-keys/:id/test", ({ params }) =>
        HttpResponse.json({ id: params["id"], status: "active", last_error_code: "transient" }),
      ),
    );
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("button", { name: "Kiểm tra Gemini chính" }));
    expect(await screen.findByText("Kiểm tra không đạt: Lỗi mạng tạm thời")).toBeInTheDocument();
    expect(screen.queryByText("Key hoạt động bình thường")).not.toBeInTheDocument();
  });

  it("replaces the secret of a broken key and brings it back to active", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("button", { name: "Thay key của OpenAI thử nghiệm" }));
    const drawer = await screen.findByRole("dialog", { name: "Thay key" });
    await user.type(within(drawer).getByLabelText("OpenAI API key"), "sk-new-key-m0n1");
    await user.click(within(drawer).getByRole("button", { name: "Kiểm tra và thay" }));
    await confirmStepUp(user);
    expect(await screen.findByText("Đã thay key")).toBeInTheDocument();
    const row = await rowOf("OpenAI thử nghiệm");
    expect(await within(row).findByText("••••m0n1")).toBeInTheDocument();
    expect(within(row).getByText("Đang dùng")).toBeInTheDocument();
  });

  it("edits the label, model and limits of a key", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("button", { name: "Sửa Gemini chính" }));
    const drawer = await screen.findByRole("dialog", { name: "Sửa key" });
    const label = within(drawer).getByLabelText("Tên gợi nhớ");
    await user.clear(label);
    await user.type(label, "Gemini chính 2");
    const rpd = within(drawer).getByLabelText("Lượt gọi mỗi ngày");
    await user.clear(rpd);
    await user.type(rpd, "2000");
    await user.click(within(drawer).getByRole("button", { name: "Lưu" }));
    expect(await screen.findByText("Đã cập nhật key")).toBeInTheDocument();
    const row = await rowOf("Gemini chính 2");
    expect(within(row).getByText(/^412 \/ 2[.,]000$/)).toBeInTheDocument();
  });

  it("deletes a key only after confirmation and step-up", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("button", { name: "Xoá Gemini dự phòng nhóm marketing" }));
    const dialog = await screen.findByRole("dialog", { name: "Xoá key Gemini dự phòng nhóm marketing?" });
    await user.click(within(dialog).getByRole("button", { name: "Xoá key" }));
    await confirmStepUp(user);
    expect(await screen.findByText("Đã xoá key")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText("Gemini dự phòng nhóm marketing")).not.toBeInTheDocument();
    });
  });

  it("hides write controls without connections.manage", async () => {
    harness.server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({
          csrf_token: "t",
          user: {
            id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01",
            email: "a@lutech.vn",
            display_name: "A",
            roles: ["analyst"],
            permissions: ["connections.view"],
            app_scope: { all: true, app_ids: [] },
            step_up_expires_at: null,
            two_factor_enabled: false,
            two_factor_required: false,
          },
        }),
      ),
    );
    await mountSettings("/settings/connections");
    expect(await screen.findByText("Gemini chính")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Thêm key" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tắt Gemini chính" })).not.toBeInTheDocument();
  });

  it("no longer offers LLM providers when adding a new credential", async () => {
    const user = userEvent.setup();
    await mountSettings("/settings/connections");
    await user.click(await screen.findByRole("button", { name: "Thêm credential" }));
    const drawer = await screen.findByRole("dialog", { name: "Thêm credential" });
    const options = within(within(drawer).getByLabelText("Nền tảng")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).not.toContain("Gemini");
    expect(options.map((option) => option.textContent)).toContain("Meta");
  });
});

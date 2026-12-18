import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mountSettings, setupSettingsServer, SLOW_QUERY_MS } from "../mocks/test-support";

const harness = setupSettingsServer();

const PAGE = "/settings/ai-models";
const TABLE = "Model theo từng việc AI";

const table = () => screen.findByRole("table", { name: TABLE });

describe("settings AI models", () => {
  it("lists the three purposes with their route, price and a warning for a provider without credential", async () => {
    await mountSettings(PAGE);
    const grid = await table();
    expect(await within(grid).findByText("Giải thích Evaluation")).toBeInTheDocument();
    expect(within(grid).getByText("Soạn Insight")).toBeInTheDocument();
    expect(within(grid).getByText("Gắn Creative Attribute")).toBeInTheDocument();
    expect(within(grid).getByLabelText("Provider cho Soạn Insight")).toHaveValue("anthropic");
    expect(within(grid).getByLabelText("Model cho Soạn Insight")).toHaveValue("claude-sonnet-5-5");
    expect(within(grid).getByLabelText("Effort cho Soạn Insight")).toHaveValue("low");
    expect(within(grid).getByText("Vào $2 · ra $10 / 1M token")).toBeInTheDocument();
    expect(
      await within(grid).findByText("Chưa có credential Claude (gateway); chỉ chạy nếu máy chủ có key trong env."),
    ).toBeInTheDocument();
    expect(within(grid).getAllByText("Chỉ dùng cho Claude").length).toBeGreaterThan(0);
  });

  it("switches a purpose to Claude with a custom model id and an effort, then saves only that purpose", async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    harness.server.events.on("request:start", ({ request }) => {
      if (request.method === "PUT" && request.url.endsWith("/ai-purpose-settings")) {
        void request
          .clone()
          .json()
          .then((body: unknown) => sent.push(body));
      }
    });
    await mountSettings(PAGE);
    const grid = await table();
    const save = await screen.findByRole("button", { name: "Lưu thay đổi" });
    expect(save).toBeDisabled();

    await user.selectOptions(within(grid).getByLabelText("Provider cho Giải thích Evaluation"), "anthropic");
    await user.selectOptions(within(grid).getByLabelText("Model cho Giải thích Evaluation"), "__custom__");
    await user.type(within(grid).getByLabelText("Model ID tự nhập cho Giải thích Evaluation"), "claude-next-6");
    await user.selectOptions(within(grid).getByLabelText("Effort cho Giải thích Evaluation"), "medium");
    expect(screen.getByText("1 việc có thay đổi chưa lưu")).toBeInTheDocument();
    expect(within(grid).getByText("Ngoài danh mục: tính giá như model đắt nhất")).toBeInTheDocument();

    await user.click(save);

    expect(await screen.findByText("Đã lưu. API và workers dùng model mới trong khoảng 1 phút.")).toBeInTheDocument();
    await waitFor(() => {
      expect(sent).toEqual([
        {
          items: [
            {
              purpose: "EVALUATION_EXPLAIN",
              provider: "anthropic",
              model: "claude-next-6",
              effort: "medium",
              fallback_provider: null,
              fallback_model: null,
            },
          ],
        },
      ]);
    });
    expect(screen.getByRole("button", { name: "Lưu thay đổi" })).toBeDisabled();
  });

  it("validates before calling the API and shows the error under the field", async () => {
    const user = userEvent.setup();
    await mountSettings(PAGE);
    const grid = await table();
    await within(grid).findByText("Soạn Insight");
    await user.selectOptions(within(grid).getByLabelText("Model cho Soạn Insight"), "__custom__");
    await user.type(within(grid).getByLabelText("Model ID tự nhập cho Soạn Insight"), "bad id");
    await user.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    expect(within(grid).getByText("Model ID chỉ gồm chữ, số và . _ : / -")).toBeInTheDocument();
    expect(screen.queryByText("Đã lưu. API và workers dùng model mới trong khoảng 1 phút.")).not.toBeInTheDocument();
  });

  it("maps a server VALIDATION_FAILED to the row it names", async () => {
    const user = userEvent.setup();
    harness.server.use(
      http.put("*/api/v1/ai-purpose-settings", () =>
        HttpResponse.json({ code: "VALIDATION_FAILED", params: { field: "items.0.fallback_model" } }, { status: 400 }),
      ),
    );
    await mountSettings(PAGE);
    const grid = await table();
    await within(grid).findByText("Gắn Creative Attribute");
    await user.selectOptions(within(grid).getByLabelText("Provider fallback cho Gắn Creative Attribute"), "openai");
    await user.click(screen.getByRole("button", { name: "Lưu thay đổi" }));
    expect(await within(grid).findByText("Máy chủ không chấp nhận giá trị này")).toBeInTheDocument();
    expect(screen.getByText("Dữ liệu chưa hợp lệ. Kiểm tra các trường được đánh dấu.")).toBeInTheDocument();
  });

  it("resets edits back to the saved routes", async () => {
    const user = userEvent.setup();
    await mountSettings(PAGE);
    const grid = await table();
    await within(grid).findByText("Soạn Insight");
    await user.selectOptions(within(grid).getByLabelText("Provider cho Soạn Insight"), "");
    expect(within(grid).getByLabelText("Provider cho Soạn Insight")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Hoàn tác" }));
    expect(within(grid).getByLabelText("Provider cho Soạn Insight")).toHaveValue("anthropic");
  });

  it("shows an error state with retry when the settings cannot be loaded", async () => {
    harness.server.use(
      http.get("*/api/v1/ai-purpose-settings", () => HttpResponse.json({ code: "BOOM", params: {} }, { status: 500 })),
    );
    await mountSettings(PAGE);
    const alert = await screen.findByRole("alert", {}, { timeout: SLOW_QUERY_MS });
    expect(within(alert).getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  it("is read-only without connections.manage", async () => {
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
    await mountSettings(PAGE);
    expect(await screen.findByText("Bạn chỉ có quyền xem mục này.")).toBeInTheDocument();
    const grid = await table();
    await within(grid).findByText("Soạn Insight");
    expect(within(grid).getByLabelText("Provider cho Soạn Insight")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Lưu thay đổi" })).not.toBeInTheDocument();
  });
});

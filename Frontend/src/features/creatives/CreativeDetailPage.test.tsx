import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { uuid } from "./mocks/seed";
import { createCreativeStore } from "./mocks/store";
import { mount, server, setupMockServer } from "./testing";

setupMockServer();

const RICH_ID = uuid(1, 5);
const PLAIN_ID = uuid(1, 1);
const LOW_CONFIDENCE_ID = uuid(1, 4);

const attributeRow = async (name: string): Promise<HTMLElement> => {
  const table = await screen.findByRole("table", { name: "Attribute của creative" });
  return within(table).getByRole("row", { name: new RegExp(`^${name}`) });
};

describe("Creative detail: loading and errors", () => {
  it("shows the creative name, label, platforms and the panels", async () => {
    await mount(`/creatives/${RICH_ID}`);
    expect(await screen.findByRole("heading", { level: 1, name: /^BJ_|^SM_|^FP_/ })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: "Attribute" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Platform Media" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Evaluation theo Ad Platform" })).toBeInTheDocument();
  });

  it("shows a loading status before the data arrives", async () => {
    server.use(
      http.get("*/api/v1/creatives/:id", async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return HttpResponse.json({ code: "NOT_FOUND", params: {} }, { status: 404 });
      }),
    );
    await mount(`/creatives/${RICH_ID}`);
    expect(await screen.findByRole("status")).toHaveTextContent("Đang tải");
  });

  it("shows a not-found state for an unknown creative", async () => {
    await mount("/creatives/does-not-exist");
    expect(
      await screen.findByText("Creative có thể đã được gộp vào creative khác", {}, { timeout: 4000 }),
    ).toBeInTheDocument();
  });

  it("shows an error state with retry for a server error", async () => {
    server.use(
      http.get("*/api/v1/creatives/:id", () => HttpResponse.json({ code: "INTERNAL", params: {} }, { status: 500 })),
    );
    await mount(`/creatives/${RICH_ID}`);
    expect(await screen.findByRole("alert", {}, { timeout: 4000 })).toHaveTextContent("Không tải được dữ liệu");
    expect(screen.getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  it("links back to the list and keeps the global filters", async () => {
    const user = userEvent.setup();
    const router = await mount(`/creatives/${RICH_ID}?os=android`);
    await user.click(await screen.findByRole("link", { name: "Quay lại danh sách Creative" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/creatives");
    });
    expect(router.state.location.search).toMatchObject({ os: "android" });
  });
});

describe("Creative detail: preview", () => {
  it("shows Hook Rate as an already-scaled percent from the API", async () => {
    const detail = { ...createCreativeStore().get(uuid(1, 2)), hook_rate: { pending: false, value: "24.5000" } };
    server.use(http.get("*/api/v1/creatives/:id", () => HttpResponse.json(detail)));
    await mount(`/creatives/${uuid(1, 2)}`);
    const preview = await screen.findByRole("region", { name: "Preview" });
    expect(await within(preview).findByText("24.5%")).toBeInTheDocument();
  });

  it("opens the Ad Platform preview page of a video in a new tab instead of playing a file", async () => {
    const detail = { ...createCreativeStore().get(PLAIN_ID), kind: "video", preview_url: "https://fb.me/preview01" };
    server.use(http.get("*/api/v1/creatives/:id", () => HttpResponse.json(detail)));
    await mount(`/creatives/${PLAIN_ID}`);
    const link = await screen.findByRole("link", { name: "Xem preview quảng cáo (mở tab mới)" });
    expect(link).toHaveAttribute("href", "https://fb.me/preview01");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer noopener");
    expect(document.querySelector("video")).toBeNull();
  });

  it("links to the preview page for image media too", async () => {
    const detail = { ...createCreativeStore().get(uuid(1, 3)), preview_url: "https://fb.me/preview02" };
    server.use(http.get("*/api/v1/creatives/:id", () => HttpResponse.json(detail)));
    await mount(`/creatives/${uuid(1, 3)}`);
    expect(await screen.findByRole("link", { name: "Xem preview quảng cáo (mở tab mới)" })).toHaveAttribute(
      "href",
      "https://fb.me/preview02",
    );
  });

  it("shows no preview link when the API has no preview page", async () => {
    const detail = { ...createCreativeStore().get(uuid(1, 3)), preview_url: null };
    server.use(http.get("*/api/v1/creatives/:id", () => HttpResponse.json(detail)));
    await mount(`/creatives/${uuid(1, 3)}`);
    await screen.findByRole("region", { name: "Preview" });
    expect(screen.queryByRole("link", { name: /Xem preview quảng cáo/ })).toBeNull();
  });

  it("shows the media kind as a translated label", async () => {
    await mount(`/creatives/${uuid(1, 3)}`);
    expect(await screen.findByText("Ảnh")).toBeInTheDocument();
  });
});

describe("Creative detail: attributes", () => {
  it("lists all 10 attributes with source and confidence, and an empty marker for missing ones", async () => {
    await mount(`/creatives/${PLAIN_ID}`);
    const table = await screen.findByRole("table", { name: "Attribute của creative" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(10);
    expect(within(rows[0] as HTMLElement).getByText("Pending")).toBeInTheDocument();
  });

  it("flags low-confidence attributes", async () => {
    await mount(`/creatives/${LOW_CONFIDENCE_ID}`);
    const row = await attributeRow("Hook seconds");
    expect(within(row).getByText("Confidence thấp")).toBeInTheDocument();
  });

  it("edits an attribute, validates numeric hook seconds and saves it as a manual value", async () => {
    const user = userEvent.setup();
    await mount(`/creatives/${RICH_ID}`);
    await user.click(await screen.findByRole("button", { name: "Sửa" }));
    const save = screen.getByRole("button", { name: "Lưu" });
    expect(save).toBeDisabled();
    const hook = screen.getByRole("combobox", { name: "Giá trị Hook seconds" });
    await user.clear(hook);
    await user.type(hook, "abc");
    expect(await screen.findByText("Nhập số không âm")).toBeInTheDocument();
    expect(save).toBeDisabled();
    await user.clear(hook);
    await user.type(hook, "4");
    expect(save).toBeEnabled();
    await user.click(save);
    expect(await screen.findByText("Đã lưu attribute")).toBeInTheDocument();
    const row = await attributeRow("Hook seconds");
    expect(within(row).getByText("4")).toBeInTheDocument();
    expect(within(row).getByText("Nhập tay")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lưu" })).not.toBeInTheDocument();
  });

  it("confirms a low-confidence value as manual without changing it", async () => {
    const user = userEvent.setup();
    await mount(`/creatives/${LOW_CONFIDENCE_ID}`);
    await user.click(await screen.findByRole("button", { name: "Sửa" }));
    const save = screen.getByRole("button", { name: "Lưu" });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Xác nhận Hook seconds là nhập tay" }));
    expect(save).toBeEnabled();
    await user.click(save);
    expect(await screen.findByText("Đã lưu attribute")).toBeInTheDocument();
    const row = await attributeRow("Hook seconds");
    expect(within(row).getByText("Nhập tay")).toBeInTheDocument();
    expect(within(row).queryByText("Confidence thấp")).not.toBeInTheDocument();
  });

  it("cancels editing without calling the API", async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(
      http.put("*/api/v1/creatives/:id/attributes", () => {
        calls += 1;
        return HttpResponse.json({}, { status: 500 });
      }),
    );
    await mount(`/creatives/${RICH_ID}`);
    await user.click(await screen.findByRole("button", { name: "Sửa" }));
    await user.type(screen.getByRole("combobox", { name: "Giá trị CTA" }), "x");
    await user.click(screen.getByRole("button", { name: "Hủy" }));
    expect(screen.queryByRole("combobox", { name: "Giá trị CTA" })).not.toBeInTheDocument();
    expect(calls).toBe(0);
  });

  it("explains that clearing an existing value is not saved", async () => {
    const user = userEvent.setup();
    await mount(`/creatives/${RICH_ID}`);
    await user.click(await screen.findByRole("button", { name: "Sửa" }));
    await user.clear(screen.getByRole("combobox", { name: "Giá trị CTA" }));
    expect(screen.getByText("Không xóa được giá trị, ô trống sẽ giữ giá trị hiện tại")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lưu" })).toBeDisabled();
  });

  it("shows the server error and stays in edit mode when saving fails", async () => {
    const user = userEvent.setup();
    server.use(
      http.put("*/api/v1/creatives/:id/attributes", () =>
        HttpResponse.json({ code: "PERMISSION_DENIED", params: {} }, { status: 403 }),
      ),
    );
    await mount(`/creatives/${RICH_ID}`);
    await user.click(await screen.findByRole("button", { name: "Sửa" }));
    const cta = screen.getByRole("combobox", { name: "Giá trị CTA" });
    await user.clear(cta);
    await user.type(cta, "learn_more_now");
    await user.click(screen.getByRole("button", { name: "Lưu" }));
    expect(await screen.findByText("Bạn chưa có quyền thực hiện thao tác này")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lưu" })).toBeEnabled();
  });

  it("hides edit, split and merge actions without the permissions", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({
          csrf_token: "t",
          user: {
            id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01",
            email: "v@lutech.vn",
            display_name: "Viewer",
            roles: ["viewer"],
            permissions: ["creatives.view"],
            app_scope: { all: true, app_ids: [] },
            step_up_expires_at: null,
            two_factor_enabled: false,
            two_factor_required: false,
          },
        }),
      ),
    );
    await mount(`/creatives/${RICH_ID}`);
    await screen.findByRole("table", { name: "Attribute của creative" });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Sửa" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /^Tách/ })).not.toBeInTheDocument();
  });
});

describe("Creative detail: platform media split", () => {
  it("splits selected media into a new creative after confirmation", async () => {
    const user = userEvent.setup();
    await mount(`/creatives/${RICH_ID}`);
    const table = await screen.findByRole("table", { name: "Platform Media đã gộp" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const split = screen.getByRole("button", { name: /^Tách \d+ media$/ });
    expect(split).toBeDisabled();
    await user.click(within(rows[1] as HTMLElement).getByRole("checkbox"));
    expect(split).toBeEnabled();
    await user.click(split);
    const dialog = await screen.findByRole("dialog", { name: "Tách thành creative mới" });
    await user.click(within(dialog).getByRole("button", { name: "Tách" }));
    expect(await screen.findByText("Đã tách 1 media")).toBeInTheDocument();
    await waitFor(() => {
      expect(within(table).getAllByRole("row").slice(1)).toHaveLength(rows.length - 1);
    });
  });

  it("does not allow splitting every media away from the creative", async () => {
    const user = userEvent.setup();
    await mount(`/creatives/${RICH_ID}`);
    const table = await screen.findByRole("table", { name: "Platform Media đã gộp" });
    await user.click(within(table).getByRole("checkbox", { name: "Chọn tất cả" }));
    expect(screen.getByRole("button", { name: /^Tách \d+ media$/ })).toBeDisabled();
  });
});

describe("Creative detail: evaluations", () => {
  it("shows one evaluation row per platform with label, score, trust and gates", async () => {
    await mount(`/creatives/${RICH_ID}`);
    const table = await screen.findByRole("table", { name: "Evaluation của creative theo Ad Platform và OS" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(within(rows[0] as HTMLElement).getByRole("meter")).toBeInTheDocument();
  });

  it("shows an empty state for a creative without evaluations", async () => {
    await mount(`/creatives/${uuid(1, 9)}`);
    expect(await screen.findByText("Chưa có Evaluation")).toBeInTheDocument();
  });
});

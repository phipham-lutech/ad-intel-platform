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

describe("Creative detail: delivery metrics", () => {
  const strip = async (): Promise<HTMLElement> => screen.findByRole("group", { name: "Chỉ số" });

  it("labels platform-reported installs and CPI as Meta báo and keeps Adjust IPM pending with a reason", async () => {
    await mount(`/creatives/${uuid(1, 2)}`);
    const kpis = await strip();
    const installs = within(kpis).getByTestId("kpi-platformInstalls");
    expect(installs).toHaveTextContent(/^InstallsMeta báo[\d,]+$/);
    expect(within(kpis).getByTestId("kpi-platformCpi")).toHaveTextContent(/^CPIMeta báo\$[\d.,]+$/);
    expect(within(within(kpis).getByTestId("kpi-ipm")).getByText("Pending")).toBeInTheDocument();
    expect(within(kpis).queryByTestId("kpi-roasD0")).not.toBeInTheDocument();
  });

  it("formats the range hook rate as a 0..1 ratio", async () => {
    const base = createCreativeStore().get(uuid(1, 2));
    const detail = { ...base, delivery: { ...base.delivery, hook_rate: { pending: false, value: "0.245" } } };
    server.use(http.get("*/api/v1/creatives/:id", () => HttpResponse.json(detail)));
    await mount(`/creatives/${uuid(1, 2)}`);
    expect(within(await strip()).getByTestId("kpi-hookRate")).toHaveTextContent("24.5%");
  });

  it("withholds the hook rate of a video that runs on several Ad Platforms", async () => {
    await mount(`/creatives/${LOW_CONFIDENCE_ID}`);
    const hook = within(await strip()).getByTestId("kpi-hookRate");
    expect(within(hook).getByText("Pending")).toBeInTheDocument();
    expect(screen.queryByText("Hook Rate", { selector: "li" })).not.toBeInTheDocument();
  });

  it("lists the hook rate of each Ad Platform when the creative runs on several", async () => {
    const base = createCreativeStore().get(LOW_CONFIDENCE_ID);
    const detail = {
      ...base,
      hook_rate_by_platform: [
        { platform: "meta", hook_rate: { pending: false, value: "30" } },
        { platform: "tiktok", hook_rate: { pending: false, value: "20" } },
      ],
    };
    server.use(http.get("*/api/v1/creatives/:id", () => HttpResponse.json(detail)));
    await mount(`/creatives/${LOW_CONFIDENCE_ID}`);
    expect(within(await strip()).getByTestId("kpi-hookRate")).toHaveTextContent("Meta 30.0% · TikTok 20.0%");
  });

  it("shows Không áp dụng instead of a hook rate for an image creative", async () => {
    await mount(`/creatives/${uuid(1, 3)}`);
    expect(within(await strip()).getByTestId("kpi-hookRate")).toHaveTextContent("Không áp dụng");
  });

  it("adds ROAS only when the creative has cohort data", async () => {
    await mount(`/creatives/${PLAIN_ID}`);
    const kpis = await strip();
    expect(within(kpis).getByTestId("kpi-roasD0")).toHaveTextContent(/%$/);
    expect(within(kpis).getByTestId("kpi-roasDn")).toBeInTheDocument();
  });

  it("shows an empty daily chart that points to the date range when nothing was delivered", async () => {
    server.use(
      http.get("*/api/v1/creatives/:id/daily", () =>
        HttpResponse.json({
          from: "2026-11-16",
          to: "2026-12-15",
          freshness: { delivery_synced_at: null, cohort_synced_at: null },
          totals: createCreativeStore().get(RICH_ID).delivery,
          days: [],
        }),
      ),
    );
    await mount(`/creatives/${RICH_ID}`);
    expect(await screen.findByText("Không có Delivery trong khoảng ngày này")).toBeInTheDocument();
  });

  it("keeps the page when only the daily report fails, with a retry inside the chart", async () => {
    server.use(
      http.get("*/api/v1/creatives/:id/daily", () =>
        HttpResponse.json({ code: "INTERNAL", params: {} }, { status: 500 }),
      ),
    );
    await mount(`/creatives/${RICH_ID}`);
    const chart = await screen.findByRole("region", { name: "Theo ngày" });
    expect(await within(chart).findByRole("alert", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(within(chart).getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Chỉ số" })).toBeInTheDocument();
  });
});

describe("Creative detail: campaigns, ads and provenance", () => {
  it("links every campaign to the campaign drawer on the Campaigns page", async () => {
    const user = userEvent.setup();
    const router = await mount(`/creatives/${RICH_ID}?os=android`);
    const table = await screen.findByRole("table", { name: "Campaign và Ad dùng Creative này" });
    const links = within(table).getAllByRole("link", { name: /^Mở Campaign / });
    expect(links.length).toBeGreaterThan(0);
    await user.click(links[0] as HTMLElement);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/campaigns");
    });
    const search: Record<string, unknown> = router.state.location.search;
    expect(search).toMatchObject({ os: "android" });
    expect(search["campaign"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("lists each campaign followed by its ads with their Ad Platform ids", async () => {
    await mount(`/creatives/${RICH_ID}`);
    const table = await screen.findByRole("table", { name: "Campaign và Ad dùng Creative này" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(within(rows[0] as HTMLElement).getByRole("link", { name: /^Mở Campaign / })).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText(/^1202\d{14}$/)).toBeInTheDocument();
  });

  it("shows the AI analysis with its model and the raw result", async () => {
    await mount(`/creatives/${RICH_ID}`);
    const panel = await screen.findByRole("region", { name: "Phân tích AI" });
    expect(within(panel).getByText(/gemini-2\.5-flash/)).toBeInTheDocument();
    expect(within(panel).getByText("Kết quả gốc (JSON)")).toBeInTheDocument();
  });

  it("shows a dash for an AI analysis whose model is no longer recorded", async () => {
    const base = createCreativeStore().get(RICH_ID);
    const analysis = base.ai_analysis ?? { analyzed_at: "2026-12-10T03:00:00+07:00", summary: null, raw: {} };
    const detail = { ...base, ai_analysis: { ...analysis, model: null } };
    server.use(http.get("*/api/v1/creatives/:id", () => HttpResponse.json(detail)));
    await mount(`/creatives/${RICH_ID}`);
    const panel = await screen.findByRole("region", { name: "Phân tích AI" });
    expect(within(panel).getByText(/^— · /)).toBeInTheDocument();
  });

  it("records where every figure came from", async () => {
    await mount(`/creatives/${RICH_ID}`);
    const panel = await screen.findByRole("region", { name: "Nguồn dữ liệu" });
    for (const term of ["Delivery", "Cohort Adjust", "Ad ID trên Ad Platform", "Platform Media", "Model AI"]) {
      expect(within(panel).getByText(term)).toBeInTheDocument();
    }
    const media = createCreativeStore().get(RICH_ID).platform_media;
    const links = within(panel).getAllByText(/^gộp bằng (Ads Management|pHash|Nhập tay), độ khớp \d\.\d{2}$/);
    expect(links).toHaveLength(media.length);
    expect(within(panel).getByText("Adjust chưa trả số liệu cấp Creative")).toBeInTheDocument();
  });
});

describe("Creative detail: many Platform Media", () => {
  const TOTAL = 8;
  const base = createCreativeStore().get(RICH_ID);
  const first = base.platform_media[0];
  if (first === undefined) throw new Error("the seed creative has no Platform Media");
  const media = Array.from({ length: TOTAL }, (_, index) => ({
    ...first,
    id: uuid(9, index + 1),
    external_ref: `media-${String(index + 1)}`,
  }));

  const serveManyMedia = (): void => {
    server.use(
      http.get("*/api/v1/creatives/:id", ({ params }) =>
        // The summary has its own handler further down the list.
        params["id"] === "summary" ? undefined : HttpResponse.json({ ...base, platform_media: media }),
      ),
    );
  };
  const mediaRows = (scope: HTMLElement): HTMLElement[] =>
    within(within(scope).getByRole("table", { name: "Platform Media đã gộp" }))
      .getAllByRole("row")
      .slice(1);

  const openDrawer = async (): Promise<HTMLElement> => {
    serveManyMedia();
    const user = userEvent.setup();
    await mount("/creatives?view=grid");
    const grid = await screen.findByRole("list", { name: "Lưới creative" });
    await user.click(within(grid).getAllByRole("button", { name: /^Mở / })[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("table", { name: "Platform Media đã gộp" });
    return dialog;
  };

  it("shows the first five in the drawer and the rest after a click on +n", async () => {
    const user = userEvent.setup();
    const drawer = await openDrawer();
    const panel = within(drawer).getByRole("region", { name: "Platform Media" });
    expect(mediaRows(drawer)).toHaveLength(5);
    expect(within(panel).getByText("media-1")).toBeInTheDocument();
    expect(within(panel).queryByText("media-6")).not.toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "+3 media khác" }));
    expect(mediaRows(drawer)).toHaveLength(TOTAL);
    await user.click(within(panel).getByRole("button", { name: "Thu gọn" }));
    expect(mediaRows(drawer)).toHaveLength(5);
  });

  it("drops the selection of a media that the short list hides again", async () => {
    const user = userEvent.setup();
    const drawer = await openDrawer();
    const panel = within(drawer).getByRole("region", { name: "Platform Media" });
    await user.click(within(panel).getByRole("button", { name: "+3 media khác" }));
    await user.click(within(panel).getByRole("checkbox", { name: /media-1$/ }));
    await user.click(within(panel).getByRole("checkbox", { name: /media-7$/ }));
    expect(within(panel).getByRole("button", { name: "Tách 2 media" })).toBeEnabled();
    await user.click(within(panel).getByRole("button", { name: "Thu gọn" }));
    expect(within(panel).getByRole("button", { name: "Tách 1 media" })).toBeEnabled();
  });

  it("shortens the media of the provenance panel too", async () => {
    const drawer = await openDrawer();
    const panel = within(drawer).getByRole("region", { name: "Nguồn dữ liệu" });
    expect(within(panel).getAllByText(/^gộp bằng /)).toHaveLength(5);
    expect(within(panel).getByRole("button", { name: "+3 media khác" })).toHaveAttribute("aria-expanded", "false");
  });

  it("puts the attributes between the figures and the daily chart in the drawer", async () => {
    const drawer = await openDrawer();
    const titles = within(drawer)
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    const attributes = titles.indexOf("Attribute");
    expect(attributes).toBeGreaterThan(titles.indexOf("Phân tích AI"));
    expect(titles[attributes + 1]).toBe("Theo ngày");
    expect(titles.indexOf("Evaluation theo Ad Platform")).toBeGreaterThan(attributes + 1);
  });

  it("lists every media on the full page, without a +n button", async () => {
    serveManyMedia();
    await mount(`/creatives/${RICH_ID}`);
    const panel = await screen.findByRole("region", { name: "Platform Media" });
    expect(mediaRows(panel)).toHaveLength(TOTAL);
    expect(screen.queryByRole("button", { name: /media khác$/ })).not.toBeInTheDocument();
  });
});

describe("Creative detail: attributes", () => {
  it("lists all 11 attributes with source and confidence, and an empty marker for missing ones", async () => {
    await mount(`/creatives/${PLAIN_ID}`);
    const table = await screen.findByRole("table", { name: "Attribute của creative" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(11);
    expect(within(rows[0] as HTMLElement).getByText("Pending")).toBeInTheDocument();
  });

  it("flags low-confidence attributes", async () => {
    await mount(`/creatives/${LOW_CONFIDENCE_ID}`);
    const row = await attributeRow("Hook Timing");
    expect(within(row).getByText("Confidence thấp")).toBeInTheDocument();
  });

  it("edits an attribute, validates numeric hook seconds and saves it as a manual value", async () => {
    const user = userEvent.setup();
    await mount(`/creatives/${RICH_ID}`);
    await user.click(await screen.findByRole("button", { name: "Sửa" }));
    const save = screen.getByRole("button", { name: "Lưu" });
    expect(save).toBeDisabled();
    const hook = screen.getByRole("combobox", { name: "Giá trị Hook Timing" });
    await user.clear(hook);
    await user.type(hook, "abc");
    expect(await screen.findByText("Nhập số không âm")).toBeInTheDocument();
    expect(save).toBeDisabled();
    await user.clear(hook);
    await user.type(hook, "4");
    expect(save).toBeEnabled();
    await user.click(save);
    expect(await screen.findByText("Đã lưu attribute")).toBeInTheDocument();
    const row = await attributeRow("Hook Timing");
    const [valueCell, sourceCell] = within(row).getAllByRole("cell") as [HTMLElement, HTMLElement];
    expect(within(valueCell).getByText("4")).toBeInTheDocument();
    expect(within(sourceCell).getByText("Nhập tay")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Lưu" })).not.toBeInTheDocument();
  });

  it("confirms a low-confidence value as manual without changing it", async () => {
    const user = userEvent.setup();
    await mount(`/creatives/${LOW_CONFIDENCE_ID}`);
    await user.click(await screen.findByRole("button", { name: "Sửa" }));
    const save = screen.getByRole("button", { name: "Lưu" });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Xác nhận Hook Timing là nhập tay" }));
    expect(save).toBeEnabled();
    await user.click(save);
    expect(await screen.findByText("Đã lưu attribute")).toBeInTheDocument();
    const row = await attributeRow("Hook Timing");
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

  it("explains an empty evaluation by the missing Adjust cohort", async () => {
    await mount(`/creatives/${uuid(1, 9)}`);
    expect(await screen.findByText("Chưa có Evaluation")).toBeInTheDocument();
    expect(screen.getByText(/Gate Installs \(G3\) cần số này/)).toBeInTheDocument();
  });
});

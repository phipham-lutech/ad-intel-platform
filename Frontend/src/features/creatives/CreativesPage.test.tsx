import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { handlers } from "../../app/mocks/handlers";

import { mount, server, setupMockServer } from "./testing";

setupMockServer();

const rowsOf = (): HTMLElement[] =>
  within(screen.getByRole("table", { name: "Danh sách creative" }))
    .getAllByRole("row")
    .slice(1);

const waitForRows = async (): Promise<HTMLElement[]> => {
  await waitFor(() => {
    expect(screen.queryAllByTestId("skeleton-row")).toHaveLength(0);
    expect(rowsOf().length).toBeGreaterThan(0);
  });
  return rowsOf();
};

describe("Creatives list", () => {
  it("shows skeleton rows while loading", async () => {
    server.use(
      http.get("*/api/v1/creatives", async () => {
        await delay(200);
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );
    await mount("/creatives");
    expect((await screen.findAllByTestId("skeleton-row")).length).toBeGreaterThan(0);
    expect(await screen.findByText("Không có creative phù hợp")).toBeInTheDocument();
  });

  it("shows one row per creative with label, platform and spend", async () => {
    await mount("/creatives");
    expect(await screen.findByRole("heading", { level: 1, name: "Creative" })).toBeInTheDocument();
    const rows = await waitForRows();
    expect(rows).toHaveLength(25);
    expect(within(rows[0] as HTMLElement).getAllByText(/^\$/).length).toBeGreaterThan(0);
  });

  it("summarises every creative in scope above the table", async () => {
    server.use(
      http.get("*/api/v1/creatives/summary", () =>
        HttpResponse.json({
          creatives: 6885,
          with_ai_attributes: 412,
          multi_campaign: 2523,
          latest_delivery_date: "2026-12-12",
        }),
      ),
    );
    await mount("/creatives");
    await waitForRows();
    const figure = async (label: string) => (await screen.findByText(label, { selector: "span" })).parentElement;
    expect((await screen.findByLabelText("Phạm vi số tổng hợp")).closest(".inline-flex")).toHaveTextContent(
      "6,885Creative",
    );
    expect(await figure("có attribute AI")).toHaveTextContent("412");
    expect(await figure("chạy ở từ 2 Campaign")).toHaveTextContent("2,523");
    expect(await figure("Delivery mới nhất")).toHaveTextContent("12/12");
    expect(await figure("Spend")).toHaveTextContent("$");
  });

  it("keeps the table when the summary cannot be loaded", async () => {
    server.use(
      http.get("*/api/v1/creatives/summary", () =>
        HttpResponse.json({ code: "ANALYTICS_UNAVAILABLE", params: {} }, { status: 503 }),
      ),
    );
    await mount("/creatives");
    expect(await waitForRows()).toHaveLength(25);
    expect(await screen.findByText("Không tải được số tổng hợp", undefined, { timeout: 5000 })).toBeInTheDocument();
  });

  it("shows a placeholder while the summary loads", async () => {
    server.use(http.get("*/api/v1/creatives/summary", () => delay("infinite")));
    await mount("/creatives");
    await waitForRows();
    expect(screen.getByTestId("summary-skeleton")).toBeInTheDocument();
  });

  it("labels platform-reported installs and CPI as Meta báo and keeps the detail-only columns out", async () => {
    await mount("/creatives");
    const rows = await waitForRows();
    expect(screen.getByRole("columnheader", { name: /Installs \(Meta báo\)/ })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /CPI \(Meta báo\)/ })).toBeInTheDocument();
    for (const name of ["CPM", "Campaign", "Ngày chạy", "Ad Platform", "Attribute"]) {
      expect(screen.queryByRole("columnheader", { name })).not.toBeInTheDocument();
    }
    expect(within(rows[0] as HTMLElement).getByText(/^(Video|Ảnh|Playable)( · (Meta|Google|TikTok))+$/)).toBeVisible();
  });

  it("shows Không áp dụng for the hook rate of an image creative", async () => {
    await mount("/creatives?platform=meta");
    await waitForRows();
    expect(screen.getAllByText("Không áp dụng").length).toBeGreaterThan(0);
  });

  it("sorts by spend descending by default and flips when the Spend header is clicked", async () => {
    const user = userEvent.setup();
    await mount("/creatives");
    const spendOf = (row: HTMLElement): number =>
      Number((within(row).getAllByText(/^\$[\d,]+$/)[0]?.textContent ?? "").replace(/[$,]/g, ""));
    const first = await waitForRows();
    expect(spendOf(first[0] as HTMLElement)).toBeGreaterThan(spendOf(first[1] as HTMLElement));
    await user.click(screen.getByRole("button", { name: "Sắp xếp Spend" }));
    await waitFor(() => {
      const rows = rowsOf();
      expect(spendOf(rows[0] as HTMLElement)).toBeLessThan(spendOf(rows[1] as HTMLElement));
    });
  });

  it("filters by Label", async () => {
    const user = userEvent.setup();
    await mount("/creatives");
    await waitForRows();
    await user.selectOptions(screen.getByRole("combobox", { name: "Label" }), "winner");
    await waitFor(() => {
      const rows = rowsOf();
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(within(row).getByText("Winner")).toBeInTheDocument();
    });
  });

  it("searches by name after a short debounce", async () => {
    const user = userEvent.setup();
    await mount("/creatives");
    await waitForRows();
    await user.type(screen.getByRole("searchbox", { name: "Tìm creative" }), "Tutorial");
    await waitFor(() => {
      const rows = rowsOf();
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(within(row).getByText(/Tutorial/)).toBeInTheDocument();
    });
  });

  it("filters by attribute and value", async () => {
    const user = userEvent.setup();
    await mount("/creatives");
    await waitForRows();
    expect(screen.getByRole("combobox", { name: "Giá trị attribute" })).toBeDisabled();
    await user.selectOptions(screen.getByRole("combobox", { name: "Attribute" }), "cta");
    await user.type(screen.getByRole("combobox", { name: "Giá trị attribute" }), "play_now");
    await waitFor(() => {
      expect(rowsOf().length).toBeGreaterThan(0);
      expect(rowsOf().length).toBeLessThan(25);
    });
  });

  it("filters by a free-text attribute value outside the suggestion list", async () => {
    const user = userEvent.setup();
    const seen: (string | null)[] = [];
    server.use(
      http.get("*/api/v1/creatives", ({ request }) => {
        seen.push(new URL(request.url).searchParams.get("attribute_value"));
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );
    await mount("/creatives");
    await user.selectOptions(screen.getByRole("combobox", { name: "Attribute" }), "aspect_ratio");
    await user.type(screen.getByRole("combobox", { name: "Giá trị attribute" }), "9:16");
    await waitFor(() => {
      expect(seen).toContain("9:16");
    });
  });

  // The api rejects missing_attributes=true until the analytics contract can express it (deferred issue).
  it("does not offer the missing attributes filter the api cannot serve yet", async () => {
    await mount("/creatives");
    await waitForRows();
    expect(screen.queryByRole("checkbox", { name: "Chưa có attribute tin cậy" })).not.toBeInTheDocument();
  });

  it("pages forward and back with the cursor", async () => {
    const user = userEvent.setup();
    await mount("/creatives");
    const first = await waitForRows();
    const firstName = first[0]?.textContent;
    await user.click(screen.getByRole("button", { name: "Sau" }));
    await waitFor(() => {
      expect(screen.getByText("26–30")).toBeInTheDocument();
    });
    expect(rowsOf()).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Sau" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Trước" }));
    await waitFor(() => {
      expect(rowsOf()[0]?.textContent).toBe(firstName);
    });
  });

  it("shows Hook Rate only when one Ad Platform is selected, with the reason in a tooltip trigger", async () => {
    await mount("/creatives");
    await waitForRows();
    expect(screen.queryByRole("columnheader", { name: /Hook Rate/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Vì sao ẩn Hook Rate")).toBeInTheDocument();
  });

  it("shows Hook Rate when the platform filter is set", async () => {
    await mount("/creatives?platform=tiktok");
    await waitForRows();
    expect(screen.getByRole("columnheader", { name: /Hook Rate/ })).toBeInTheDocument();
    expect(screen.queryByLabelText("Vì sao ẩn Hook Rate")).not.toBeInTheDocument();
  });

  it("drops a Hook Rate sort when the column is hidden again", async () => {
    const user = userEvent.setup();
    const sorts: (string | null)[] = [];
    server.events.on("request:start", ({ request }) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/creatives")) sorts.push(url.searchParams.get("sort"));
    });
    await mount("/creatives?platform=tiktok");
    await waitForRows();
    await user.click(screen.getByRole("button", { name: "Sắp xếp Hook Rate" }));
    await waitFor(() => {
      expect(sorts.at(-1)).toBe("hook_rate");
    });
    await user.selectOptions(screen.getByRole("combobox", { name: "Ad Platform" }), "all");
    await waitFor(() => {
      expect(screen.queryByRole("columnheader", { name: /Hook Rate/ })).not.toBeInTheDocument();
      expect(sorts.at(-1)).toBe("spend");
    });
    server.events.removeAllListeners();
  });

  it("shows an empty state with a way to clear filters", async () => {
    const user = userEvent.setup();
    await mount("/creatives");
    await waitForRows();
    await user.type(screen.getByRole("searchbox", { name: "Tìm creative" }), "zzzz-nothing");
    expect(await screen.findByText("Không có creative phù hợp")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Xoá bộ lọc" }));
    expect((await waitForRows()).length).toBeGreaterThan(0);
  });

  it("shows an error state and recovers on retry", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("*/api/v1/creatives", () => HttpResponse.json({ code: "INTERNAL", params: {} }, { status: 500 })),
    );
    await mount("/creatives");
    expect(await screen.findByRole("alert", {}, { timeout: 4000 })).toHaveTextContent("Đã xảy ra lỗi");
    server.resetHandlers(...handlers);
    await user.click(screen.getByRole("button", { name: "Thử lại" }));
    expect((await waitForRows()).length).toBeGreaterThan(0);
  });

  it("switches to the grid view and opens the details from a card", async () => {
    const user = userEvent.setup();
    const router = await mount("/creatives");
    await waitForRows();
    await user.click(screen.getByRole("button", { name: "Lưới" }));
    const grid = await screen.findByRole("list", { name: "Lưới creative" });
    const cards = within(grid).getAllByRole("listitem");
    expect(cards).toHaveLength(25);
    await user.click(within(cards[0] as HTMLElement).getByRole("button", { name: /^Mở / }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/creatives");
    expect(router.state.location.search).toHaveProperty("creative");
  });

  it("opens the details over the list when a row is clicked, keeping the filters", async () => {
    const user = userEvent.setup();
    const router = await mount("/creatives?os=android");
    const rows = await waitForRows();
    await user.click(within(rows[0] as HTMLElement).getByText(/^[A-Z]{2}_/));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/creatives");
    expect(router.state.location.search).toHaveProperty("creative");
    expect(router.state.location.search).toMatchObject({ os: "android" });
  });
});

describe("Creatives merge", () => {
  it("enables the merge action from two selected creatives and merges into the chosen one", async () => {
    const user = userEvent.setup();
    await mount("/creatives");
    const rows = await waitForRows();
    const mergeButton = screen.getByRole("button", { name: /^Gộp( \d+)? creative$/ });
    expect(mergeButton).toBeDisabled();
    await user.click(within(rows[0] as HTMLElement).getByRole("checkbox"));
    expect(mergeButton).toBeDisabled();
    await user.click(within(rows[1] as HTMLElement).getByRole("checkbox"));
    expect(mergeButton).toBeEnabled();
    expect(mergeButton).toHaveTextContent("Gộp 2 creative");
    await user.click(mergeButton);
    const dialog = await screen.findByRole("dialog", { name: "Gộp creative" });
    await user.click(within(dialog).getByRole("button", { name: "Gộp" }));
    expect(await screen.findByText("Đã gộp 2 creative")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await user.click(await screen.findByRole("button", { name: "Sau" }));
    expect(await screen.findByText("26–29")).toBeInTheDocument();
  });

  it("clears the merge selection when a filter changes", async () => {
    const user = userEvent.setup();
    await mount("/creatives");
    const rows = await waitForRows();
    await user.click(within(rows[0] as HTMLElement).getByRole("checkbox"));
    await user.click(within(rows[1] as HTMLElement).getByRole("checkbox"));
    expect(screen.getByRole("button", { name: "Gộp 2 creative" })).toBeEnabled();
    await user.selectOptions(screen.getByRole("combobox", { name: "Label" }), "winner");
    expect(screen.getByRole("button", { name: "Gộp creative" })).toBeDisabled();
  });

  it("keeps picks from other pages when selecting all rows on the current page", async () => {
    const user = userEvent.setup();
    await mount("/creatives");
    const rows = await waitForRows();
    await user.click(within(rows[0] as HTMLElement).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Sau" }));
    await waitFor(() => {
      expect(screen.getByText("26–30")).toBeInTheDocument();
    });
    await user.click(screen.getByRole("checkbox", { name: "Chọn tất cả" }));
    expect(screen.getByRole("button", { name: "Gộp 6 creative" })).toBeEnabled();
  });

  it("hides selection and merge controls without the merge_split permission", async () => {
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
    await mount("/creatives");
    await waitForRows();
    expect(screen.queryByRole("checkbox", { name: "Chọn tất cả" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Gộp( \d+)? creative$/ })).not.toBeInTheDocument();
  });
});

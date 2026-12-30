import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { AppProviders } from "../../app/AppProviders";
import { handlers } from "../../app/mocks/handlers";

import { partialWeekFrom, sortKeys } from "./key-usage";
import { KeyUsagePanel } from "./KeyUsagePanel";

import type { KeyUsage } from "./key-usage";

const server = setupServer(...handlers);
beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

const API = "*/api/v1/data-health/keys";

const mount = (platform = "all") =>
  render(
    <AppProviders>
      <KeyUsagePanel platform={platform} open onOpenChange={vi.fn()} />
    </AppProviders>,
  );

const makeKey = (overrides: Partial<KeyUsage>): KeyUsage => ({
  id: "4e1f0000-0000-4000-8000-000000000001",
  type: "platform",
  provider: "meta",
  label: "Meta System User",
  status: "active",
  last_error_code: null,
  cooldown_until: null,
  counted_from: "2026-01-01",
  requests_today: 1200,
  requests_yesterday: 0,
  requests_last_7_days: 9000,
  ...overrides,
});

const rowOf = async (name: string) => {
  const row = (await screen.findByText(name)).closest("tr");
  if (row === null) throw new Error(`no row for ${name}`);
  return within(row);
};

describe("KeyUsagePanel", () => {
  it("shows the status of each key and its requests of today, yesterday and 7 days", async () => {
    server.use(
      http.get(API, () =>
        HttpResponse.json({
          items: [
            makeKey({}),
            makeKey({ id: "k2", label: "MCC", provider: "google", status: "error", last_error_code: "X_1" }),
          ],
        }),
      ),
    );
    mount();
    const meta = await rowOf("Meta System User");
    expect(meta.getByText("Đang hoạt động")).toBeInTheDocument();
    expect(meta.getByText("1,200")).toBeInTheDocument();
    expect(meta.getByText("0")).toBeInTheDocument();
    expect(meta.getByText("9,000")).toBeInTheDocument();
    const google = await rowOf("MCC");
    expect(google.getByText("Lỗi")).toBeInTheDocument();
    expect(google.getByText("Mã lỗi X_1")).toBeInTheDocument();
  });

  it("does not show an uncounted key as zero requests", async () => {
    server.use(
      http.get(API, () =>
        HttpResponse.json({
          items: [
            makeKey({ counted_from: null, requests_today: null, requests_yesterday: null, requests_last_7_days: null }),
          ],
        }),
      ),
    );
    mount();
    const row = await rowOf("Meta System User");
    expect(row.queryByText("0")).not.toBeInTheDocument();
    expect(row.getAllByText("—")).toHaveLength(3);
  });

  it("keeps only the keys of the picked platform", async () => {
    mount("tiktok");
    expect(await screen.findByText("TikTok Business")).toBeInTheDocument();
    expect(screen.queryByText("Meta System User")).not.toBeInTheDocument();
  });

  it("opens the daily history of a key and reads a longer range on request", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByText("Meta System User"));
    const drawer = within(await screen.findByRole("dialog", { name: "Meta System User" }));
    const table = await drawer.findByRole("table", { name: "Bảng số request theo ngày của Meta System User" });
    expect(within(table).getAllByRole("row")).toHaveLength(31);

    await user.selectOptions(drawer.getByLabelText("Khoảng thời gian"), "90");
    // The counting of this key began 60 days ago, so the earlier days are left out of the table.
    await waitFor(() => {
      const longer = drawer.getByRole("table", { name: "Bảng số request theo ngày của Meta System User" });
      expect(within(longer).getAllByRole("row")).toHaveLength(62);
    });
  });

  it("says that a key has no counted request yet", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByText("Adjust"));
    const drawer = within(await screen.findByRole("dialog", { name: "Adjust" }));
    expect(await drawer.findByText("Chưa có số request")).toBeInTheDocument();
  });

  it("explains how to fix a failing platform key in its drawer", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByText("Google Ads MCC"));
    const drawer = within(await screen.findByRole("dialog", { name: "Google Ads MCC" }));
    expect(drawer.getByText(/Không giải mã được secret đã lưu/)).toBeInTheDocument();
  });

  it("offers a retry when the keys cannot be read", async () => {
    server.use(http.get(API, () => HttpResponse.json({ code: "PERMISSION_DENIED", params: {} }, { status: 403 })));
    mount();
    // The app reads a failed query once more before it gives up.
    expect(await screen.findByText("Không tải được dữ liệu", {}, { timeout: 4000 })).toBeInTheDocument();
  });
});

describe("key usage model", () => {
  it("marks a week that the counting covers only in part", () => {
    const now = Date.parse("2026-12-12T18:00:00Z");
    expect(partialWeekFrom("2026-12-07", now)).toBeNull();
    expect(partialWeekFrom("2026-12-08", now)).toBe("2026-12-08");
    expect(partialWeekFrom(null, now)).toBeNull();
  });

  it("sorts by requests with uncounted keys last in both directions", () => {
    const keys = [
      makeKey({ id: "none", requests_today: null }),
      makeKey({ id: "low", requests_today: 1 }),
      makeKey({ id: "high", requests_today: 5 }),
    ];
    const ids = (direction: "asc" | "desc") => sortKeys(keys, "today", direction).map((key) => key.id);
    expect(ids("asc")).toEqual(["low", "high", "none"]);
    expect(ids("desc")).toEqual(["high", "low", "none"]);
  });
});

import { RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AppProviders } from "../../app/AppProviders";
import { handlers } from "../../app/mocks/handlers";
import { createAppRouter } from "../../app/router";

import { MAX_PAGES } from "./api";
import { resetDataHealthMocks } from "./mocks";

import type { Schemas } from "../../api/client";

const server = setupServer(...handlers);
const scrollIntoView = vi.fn();
beforeAll(() => {
  // jsdom has no layout, so it has no scrollIntoView either.
  Element.prototype.scrollIntoView = scrollIntoView;
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  scrollIntoView.mockClear();
  server.resetHandlers();
  resetDataHealthMocks();
});
afterAll(() => {
  server.close();
});

const API = "*/api/v1";
const emptyPage = { items: [], next_cursor: null };

const EMPTY_COUNTS = {
  gap: 0,
  anomaly: 0,
  credential_error: 0,
  ai_key_error: 0,
  orphan_campaign: 0,
  untracked_account: 0,
  unmapped_campaign: 0,
  enrichment_down: 0,
  fx_provisional: 0,
  app_mapping_conflict: 0,
};

const summaryOf = (counts: Partial<typeof EMPTY_COUNTS>) =>
  http.get(`${API}/data-health/summary`, () => HttpResponse.json({ counts: { ...EMPTY_COUNTS, ...counts } }));

const mountClosed = async (url = "/health") => {
  const router = createAppRouter({ initialEntries: [url] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await screen.findByRole("heading", { level: 1, name: "Sức khỏe dữ liệu" });
  return router;
};

const mount = async (url?: string) => {
  const router = await mountClosed(url);
  fireEvent.click(screen.getByRole("button", { name: "Mở tất cả" }));
  return router;
};

const alertsTable = () => screen.getByRole("table", { name: "Cảnh báo dữ liệu đang mở" });

const waitForRows = async () => {
  await waitFor(() => {
    expect(within(alertsTable()).getAllByRole("row").length).toBeGreaterThan(2);
  });
};

const stripCell = (kind: string) => screen.getByTestId(`health-${kind}`);
const issueList = () => screen.getByRole("list", { name: "Cần xử lý" });
const okList = () => screen.getByRole("list", { name: "Đang ổn" });
const expectOk = (kind: string) => {
  expect(okList()).toContainElement(stripCell(kind));
};

describe("health signals", () => {
  it("shows the suspect hour count and the last reconciliation time", async () => {
    await mount();
    await waitFor(() => {
      expect(within(screen.getByTestId("health-suspect")).getByText("3")).toBeInTheDocument();
    });
    expect(within(screen.getByTestId("health-reconcile")).queryByText("Chưa chạy")).not.toBeInTheDocument();
  });

  it("warns when the newest reconciliation run failed after the last clean one", async () => {
    server.use(
      http.get(`${API}/data-health/reconciliation`, () =>
        HttpResponse.json({
          last_run_at: "2026-12-19T20:00:00Z",
          last_failed_at: "2026-12-20T20:05:00Z",
          last_error: "db down",
          suspect_hours: 3,
        }),
      ),
    );
    await mount();
    const cell = await screen.findByTestId("health-reconcile");
    expect(await within(cell).findByText("Lần chạy gần nhất lỗi lúc 03:05")).toBeInTheDocument();
    expect(within(cell).getByText("03:00")).toBeInTheDocument();
  });

  it("shows no failure warning when a clean run came after the last failed one", async () => {
    await mount();
    const cell = await screen.findByTestId("health-reconcile");
    expect(await within(cell).findByText("03:00")).toBeInTheDocument();
    expect(within(cell).queryByText(/Lần chạy gần nhất lỗi/)).not.toBeInTheDocument();
  });

  it("shows the open count of every health signal from the API", async () => {
    await mount();
    await waitFor(() => {
      expect(within(stripCell("gap")).getByText("5")).toBeInTheDocument();
    });
    expect(within(stripCell("anomaly")).getByText("3")).toBeInTheDocument();
    expect(within(stripCell("orphan_campaign")).getByText("2")).toBeInTheDocument();
    expect(within(stripCell("untracked_account")).getByText("1")).toBeInTheDocument();
    expect(within(stripCell("fx_provisional")).getByText("1")).toBeInTheDocument();
    expectOk("enrichment_down");
  });

  it("splits the signals into a list to handle and a list that is fine, not only by colour", async () => {
    await mount();
    await waitFor(() => {
      expect(issueList()).toContainElement(stripCell("gap"));
    });
    expect(within(stripCell("gap")).getByText(/Giờ thiếu cost/)).toBeInTheDocument();
    expectOk("enrichment_down");
    expect(issueList()).not.toContainElement(stripCell("enrichment_down"));
  });

  it("links a broken credential to the connections screen from its row", async () => {
    await mount();
    const row = await screen.findByTestId("health-credential_error");
    expect(within(row).getByRole("link", { name: "Mở Kết nối" })).toHaveAttribute("href", "/settings/connections");
  });

  it("explains the signals that only show when they are open", async () => {
    server.use(summaryOf({ unmapped_campaign: 4, app_mapping_conflict: 2 }));
    await mount();
    const unmapped = await screen.findByTestId("health-unmapped_campaign");
    expect(issueList()).toContainElement(unmapped);
    expect(within(unmapped).getByText("4")).toBeInTheDocument();
    expect(within(unmapped).getByText(/chưa gắn App/)).toBeInTheDocument();
    expect(within(stripCell("app_mapping_conflict")).getByText("2")).toBeInTheDocument();
    expect(screen.getByText("6 cảnh báo")).toBeInTheDocument();
  });

  it("filters the alert table when a signal is selected and clears it when pressed again", async () => {
    const user = userEvent.setup();
    await mount();
    await waitForRows();
    const orphan = within(stripCell("orphan_campaign")).getByRole("button");
    await user.click(orphan);
    expect(orphan).toHaveAttribute("aria-pressed", "true");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    const rows = within(alertsTable()).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(within(row).getByText("Orphan Campaign")).toBeInTheDocument();
    await user.click(orphan);
    expect(orphan).toHaveAttribute("aria-pressed", "false");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(within(alertsTable()).getAllByRole("row").length).toBeGreaterThan(3);
  });

  it("shows enrichment as Down when the API reports it", async () => {
    server.use(
      summaryOf({ enrichment_down: 1 }),
      http.get(`${API}/data-health/alerts`, () =>
        HttpResponse.json({
          items: [
            {
              id: "a1e70000-0000-4000-8000-0000000000ff",
              kind: "enrichment_down",
              ref: { source: "ads-management" },
              status: "open",
              created_at: new Date().toISOString(),
            },
          ],
          next_cursor: null,
        }),
      ),
    );
    await mount();
    await waitFor(() => {
      expect(within(stripCell("enrichment_down")).getByText("Down")).toBeInTheDocument();
    });
  });
});

describe("sections", () => {
  const header = (name: string) => screen.getByRole("button", { name });
  const closed = ["Dữ liệu về trong 48 giờ", "Ad Account đang trễ hoặc còn gap", "Key API và số request", "Cảnh báo"];

  it("opens on the list to handle and keeps the other sections folded to their headers", async () => {
    await mountClosed();
    expect(header("Cần xử lý")).toHaveAttribute("aria-expanded", "true");
    for (const name of closed) expect(header(name)).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("opens and closes a section from its header", async () => {
    const user = userEvent.setup();
    await mountClosed();
    await user.click(header("Cảnh báo"));
    expect(alertsTable()).toBeVisible();
    await user.click(header("Cảnh báo"));
    expect(screen.queryByRole("table", { name: "Cảnh báo dữ liệu đang mở" })).not.toBeInTheDocument();
  });

  it("opens and closes every section at once", async () => {
    const user = userEvent.setup();
    await mountClosed();
    await user.click(screen.getByRole("button", { name: "Mở tất cả" }));
    for (const name of closed) expect(header(name)).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: "Đóng tất cả" }));
    expect(header("Cần xử lý")).toHaveAttribute("aria-expanded", "false");
  });

  it("opens the alerts before it scrolls to the picked signal", async () => {
    const user = userEvent.setup();
    server.use(summaryOf({ gap: 2 }));
    await mountClosed();
    const list = await screen.findByRole("list", { name: "Cần xử lý" });
    const [pick] = within(list).getAllByRole("button");
    if (!pick) throw new Error("no signal to pick");
    scrollIntoView.mockImplementationOnce(() => {
      expect(alertsTable()).toBeInTheDocument();
    });
    await user.click(pick);
    expect(header("Cảnh báo")).toHaveAttribute("aria-expanded", "true");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });
});

describe("alert table", () => {
  // The Release action only exists when the backend blocks holds (VITE_ANOMALY_BLOCKING=true).
  // These tests cover that path.
  beforeEach(() => {
    vi.stubEnv("VITE_ANOMALY_BLOCKING", "true");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("lists holds, gaps and other alerts with a detail line and an action each", async () => {
    await mount();
    await waitForRows();
    const table = alertsTable();
    expect(within(table).getAllByText("Anomaly Hold").length).toBeGreaterThanOrEqual(3);
    expect(within(table).getByText(/Spend tăng đột biến · 5,120 so với 640 \(8\.0×\)/)).toBeInTheDocument();
    expect(within(table).getAllByRole("button", { name: /Nhả lô/ })).toHaveLength(3);
    expect(within(table).getAllByText("Đang chạy bù")).toHaveLength(3);
    expect(within(table).getAllByRole("link", { name: "Xử lý trong Cài đặt" }).length).toBeGreaterThanOrEqual(5);
  });

  it("names a broken credential first, says why, and links to the connections screen", async () => {
    await mount();
    await waitForRows();
    expect(within(stripCell("credential_error")).getByText("1")).toBeInTheDocument();
    const first = within(alertsTable()).getAllByRole("row")[1];
    if (first === undefined) throw new Error("no alert row");
    expect(within(first).getByText("Credential lỗi")).toBeInTheDocument();
    expect(within(first).getByText("Google Ads MCC")).toBeInTheDocument();
    expect(within(first).getByText(/Không giải mã được secret đã lưu/)).toBeInTheDocument();
    expect(within(first).getByRole("link", { name: "Mở Kết nối" })).toHaveAttribute("href", "/settings/connections");
  });

  it("names the provider without a working AI key, says why, and links to the connections screen", async () => {
    await mount();
    await waitForRows();
    expect(within(stripCell("ai_key_error")).getByText("1")).toBeInTheDocument();
    const row = within(alertsTable()).getByText("Gemini (gateway)").closest("tr");
    if (row === null) throw new Error("no AI key alert row");
    expect(within(row).getByText("Key AI lỗi")).toBeInTheDocument();
    expect(within(row).getByText(/Lỗi gần nhất: Nhà cung cấp từ chối key/)).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "Mở Kết nối" })).toHaveAttribute("href", "/settings/connections");
  });

  it("releases an Anomaly Hold after confirmation and refreshes the list", async () => {
    const user = userEvent.setup();
    await mount();
    await waitForRows();
    const release = within(alertsTable()).getByRole("button", { name: /Nhả lô LT Games VN 01/ });
    await user.click(release);
    const dialog = await screen.findByRole("dialog", { name: "Nhả lô Anomaly Hold?" });
    await user.click(within(dialog).getByRole("button", { name: "Nhả lô" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(within(alertsTable()).queryByRole("button", { name: /Nhả lô LT Games VN 01/ })).not.toBeInTheDocument();
    });
    expect(within(stripCell("anomaly")).getByText("2")).toBeInTheDocument();
    expect(await screen.findByText(/Đã nhả lô .* của LT Games VN 01/)).toBeInTheDocument();
  });

  it("does not call the API when the confirmation is cancelled", async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(
      http.post(`${API}/data-health/anomaly-holds/:id/release`, () => {
        calls += 1;
        return HttpResponse.json({}, { status: 500 });
      }),
    );
    await mount();
    await waitForRows();
    await user.click(within(alertsTable()).getByRole("button", { name: /Nhả lô LT Games VN 01/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Hủy" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(calls).toBe(0);
  });

  it("translates a release failure by error code and keeps the hold listed", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(`${API}/data-health/anomaly-holds/:id/release`, () =>
        HttpResponse.json({ code: "PERMISSION_DENIED", params: {} }, { status: 403 }),
      ),
    );
    await mount();
    await waitForRows();
    await user.click(within(alertsTable()).getByRole("button", { name: /Nhả lô LT Games VN 01/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Nhả lô" }));
    expect(await screen.findByText("Không nhả được lô: bạn chưa có quyền nhả lô")).toBeInTheDocument();
    expect(within(alertsTable()).getByRole("button", { name: /Nhả lô LT Games VN 01/ })).toBeInTheDocument();
  });

  it("sorts by the subject column", async () => {
    const user = userEvent.setup();
    await mount();
    await waitForRows();
    await user.click(screen.getByRole("button", { name: "Sắp xếp Đối tượng" }));
    const rows = within(alertsTable()).getAllByRole("row").slice(1);
    const subjects = rows.map((row) => within(row).getAllByRole("cell")[1]?.querySelector(".font-medium")?.textContent);
    const named = subjects.filter((text): text is string => text !== undefined);
    expect(named.length).toBeGreaterThan(3);
    expect(named).toEqual([...named].sort((a, b) => a.localeCompare(b)));
  });

  it("shows the empty state when there is nothing to fix", async () => {
    server.use(
      summaryOf({}),
      http.get(`${API}/data-health/gaps`, () => HttpResponse.json(emptyPage)),
      http.get(`${API}/data-health/anomaly-holds`, () => HttpResponse.json(emptyPage)),
      http.get(`${API}/data-health/alerts`, () => HttpResponse.json(emptyPage)),
    );
    await mount();
    expect(await screen.findByText("Không có cảnh báo")).toBeInTheDocument();
    expect(screen.getByText("Không có mục nào cần xử lý")).toBeInTheDocument();
    expect(within(okList()).getAllByRole("listitem")).toHaveLength(10);
    expectOk("gap");
  });

  it("shows an error state per panel and recovers on retry", async () => {
    const user = userEvent.setup();
    let failing = true;
    server.use(
      http.get(`${API}/data-health/summary`, () =>
        failing
          ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json({ counts: EMPTY_COUNTS }),
      ),
      http.get(`${API}/data-health/gaps`, () =>
        failing
          ? HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json(emptyPage),
      ),
    );
    await mount();
    // Each panel gives up on its own request, so the second alert may come after the first.
    const alerts = await waitFor(
      () => {
        const shown = screen.getAllByRole("alert");
        expect(shown.length).toBeGreaterThanOrEqual(2);
        return shown;
      },
      { timeout: 4000 },
    );
    failing = false;
    await user.click(within(alerts[0] as HTMLElement).getByRole("button", { name: "Thử lại" }));
    await waitFor(() => {
      expectOk("gap");
    });
  });
});

describe("watermark heatmap", () => {
  const heatmap = () => screen.getByRole("table", { name: /Watermark 48 giờ/ });

  it("draws 48 hourly cells for every tracked Ad Account with an hour that needs attention", async () => {
    await mount();
    await waitFor(() => {
      expect(within(heatmap()).getAllByRole("row").length).toBeGreaterThan(3);
    });
    const bodyRows = within(heatmap()).getAllByTestId("heatmap-row");
    expect(bodyRows).toHaveLength(5);
    for (const row of bodyRows) expect(row.querySelectorAll("[data-status]")).toHaveLength(48);
    expect(within(heatmap()).queryByText("LT TikTok Test")).not.toBeInTheDocument();
  });

  it("colours holds, gaps and pending hours and keeps a text alternative", async () => {
    // Without a sync time no hour waits for one, so only the listed Gaps and holds are coloured.
    server.use(http.get(`${API}/data-health/freshness`, () => HttpResponse.json(emptyPage)));
    await mount();
    await waitFor(() => {
      expect(heatmap().querySelectorAll("[data-status='anomaly_hold']")).toHaveLength(3);
    });
    expect(heatmap().querySelectorAll("[data-status='gap_retrying']")).toHaveLength(3);
    expect(heatmap().querySelectorAll("[data-status='pending']")).toHaveLength(2);
    const hold = heatmap().querySelector("[data-status='anomaly_hold']");
    expect(hold?.textContent).toMatch(/\d{2}\/\d{2} \d+:00 · có số, cần kiểm tra/);
  });

  it("says the campaign and ad list waits in a note and a row, and colours no hour for it", async () => {
    const now = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    server.use(
      http.get(`${API}/data-health/freshness`, () => HttpResponse.json(emptyPage)),
      http.get(`${API}/data-health/anomaly-holds`, () => HttpResponse.json(emptyPage)),
      http.get(`${API}/data-health/gaps`, () =>
        HttpResponse.json({
          items: [
            {
              platform: "tiktok",
              ad_account_id: "a1e70000-0000-4000-8000-0000000000aa",
              ad_account_name: "LT TikTok 09",
              reporting_date: now,
              reporting_hour: 0,
              kind: "structure",
              status: "pending",
              last_synced_at: null,
            },
          ],
          next_cursor: null,
        }),
      ),
    );
    await mount();
    expect(await screen.findByText(/Danh sách Campaign\/Ad: 1 Ad Account chờ đồng bộ/)).toBeInTheDocument();
    expect(screen.getByText("Không có giờ nào cần chú ý")).toBeInTheDocument();
    expect(await within(alertsTable()).findByText("Danh sách Campaign/Ad")).toBeInTheDocument();
  });

  it("shows the hours since the last sync as pending instead of ok", async () => {
    await mount("/health?platform=tiktok");
    await waitFor(() => {
      expect(heatmap().querySelectorAll("[data-status='anomaly_hold']")).toHaveLength(1);
    });
    // The Ad Account has never synced: every ended hour waits, apart from the hold and the hours still in grace.
    expect(heatmap().querySelectorAll("[data-status='pending']").length).toBeGreaterThanOrEqual(45);
  });

  it("asks for a sync from the header button", async () => {
    const scopes: unknown[] = [];
    server.use(
      http.post(`${API}/data-health/reconcile`, async ({ request }) => {
        scopes.push(await request.json());
        return scopes.length === 1
          ? HttpResponse.json({ status: "queued" }, { status: 202 })
          : HttpResponse.json({ code: "RECONCILE_ALREADY_QUEUED", params: {} }, { status: 409 });
      }),
    );
    const user = userEvent.setup();
    await mount();
    await user.click(await screen.findByRole("button", { name: "Đồng bộ ngay" }));
    expect(await screen.findByText(/kéo hôm nay và hôm qua trước/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Đồng bộ ngay" }));
    expect(await screen.findByText(/Đã có lệnh đồng bộ đang chờ/)).toBeInTheDocument();
    expect(scopes).toEqual([{ scope: "window" }, { scope: "window" }]);
  });

  it("says which Ad Account waits for a rate limit, in its row and after a sync request", async () => {
    const waiting = { ...syncedNow(1, "LT Games VN 01", 300), rate_limited_until: "2999-01-01T02:41:00.000Z" };
    serveFreshness([waiting, syncedNow(2, "LT Games SEA", 300)]);
    server.use(
      http.post(`${API}/data-health/reconcile`, () => HttpResponse.json({ status: "queued" }, { status: 202 })),
    );
    const user = userEvent.setup();
    await mount("/health?platform=meta");
    const notes = await screen.findAllByText("Tự thử lại lúc 09:41 01/01: Meta giới hạn tần suất");
    expect(notes).toHaveLength(1);
    expect(notes[0]?.closest("tr")).toHaveTextContent("LT Games VN 01");
    await user.click(screen.getByRole("button", { name: "Đồng bộ hôm nay" }));
    expect(await screen.findByText(/^1 Ad Account đang bị giới hạn tần suất/)).toBeInTheDocument();
  });

  it("says that a broken credential stopped the pulls of an Ad Account", async () => {
    const blocked = { ...syncedNow(1, "LT Games VN 01", 300), pull_blocked_by: "credential_error" as const };
    serveFreshness([blocked, syncedNow(2, "LT Games SEA", 300)]);
    await mount("/health?platform=meta");
    const notes = await screen.findAllByText("Ngừng kéo: credential Meta lỗi, xem Cài đặt → Kết nối");
    expect(notes).toHaveLength(1);
    expect(notes[0]?.closest("tr")).toHaveTextContent("LT Games VN 01");
    const table = screen.getByRole("table", { name: /đồng bộ trễ hoặc còn giờ/ });
    expect(within(table).getByText("Credential lỗi").closest("tr")).toHaveTextContent("LT Games VN 01");
  });

  it("asks for today only, and locks both buttons while the request is sent", async () => {
    const scopes: unknown[] = [];
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.post(`${API}/data-health/reconcile`, async ({ request }) => {
        scopes.push(await request.json());
        await held;
        return HttpResponse.json({ status: "queued" }, { status: 202 });
      }),
    );
    const user = userEvent.setup();
    await mount();
    const today = await screen.findByRole("button", { name: "Đồng bộ hôm nay" });
    const all = screen.getByRole("button", { name: "Đồng bộ ngay" });
    await user.click(today);
    await waitFor(() => {
      expect(today).toHaveAttribute("aria-busy", "true");
    });
    expect(all).toBeDisabled();
    expect(all).not.toHaveAttribute("aria-busy");
    answer();
    expect(await screen.findByText(/chỉ kéo lại số hôm nay/)).toBeInTheDocument();
    expect(all).toBeEnabled();
    expect(scopes).toEqual([{ scope: "today" }]);
  });

  it("says the account lacks the permission when a sync is refused", async () => {
    server.use(
      http.post(`${API}/data-health/reconcile`, () =>
        HttpResponse.json({ code: "PERMISSION_DENIED", params: {} }, { status: 403 }),
      ),
    );
    const user = userEvent.setup();
    await mount();
    await user.click(await screen.findByRole("button", { name: "Đồng bộ ngay" }));
    expect(await screen.findByText(/Không đồng bộ được: tài khoản chưa có quyền chạy bù/)).toBeInTheDocument();
  });

  it("explains the colours in a legend", async () => {
    await mount();
    const legend = await screen.findByRole("list", { name: "Chú giải trạng thái Watermark" });
    expect(within(legend).getAllByRole("listitem")).toHaveLength(4);
  });

  it("shows an empty state when no Ad Account is tracked", async () => {
    server.use(http.get(`${API}/ad-accounts`, () => HttpResponse.json(emptyPage)));
    server.use(
      http.get(`${API}/data-health/gaps`, () => HttpResponse.json(emptyPage)),
      http.get(`${API}/data-health/anomaly-holds`, () => HttpResponse.json(emptyPage)),
    );
    await mount();
    expect(await screen.findByText("Chưa có Ad Account được theo dõi")).toBeInTheDocument();
  });
});

const syncedNow = (n: number, name: string, minutesAgo: number) => {
  const hour = new Date(Date.now() + 6 * 3_600_000);
  return {
    platform: "meta",
    ad_account_id: `5a1f0000-0000-4000-8000-00000000000${String(n)}`,
    ad_account_name: name,
    latest_ok_date: hour.toISOString().slice(0, 10),
    latest_ok_hour: hour.getUTCHours(),
    last_synced_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    rate_limited_until: null as string | null,
    pull_blocked_by: null as Schemas["PullBlock"] | null,
  };
};

const serveFreshness = (items: ReturnType<typeof syncedNow>[]): void => {
  server.use(
    http.get(`${API}/data-health/gaps`, () => HttpResponse.json(emptyPage)),
    http.get(`${API}/data-health/anomaly-holds`, () => HttpResponse.json(emptyPage)),
    http.get(`${API}/data-health/freshness`, () => HttpResponse.json({ ...emptyPage, items })),
  );
};

describe("sync of picked hours", () => {
  const rowOf = (name: string): HTMLElement => {
    const row = within(screen.getByRole("table", { name: /Watermark 48 giờ/ }))
      .getByText(name)
      .closest("tr");
    if (row === null) throw new Error(`no heatmap row for ${name}`);
    return row;
  };
  const cellsOf = (name: string): HTMLElement[] => within(rowOf(name)).getAllByRole("button", { name: /:00 · / });
  const ready = async (name: string): Promise<void> => {
    await waitFor(() => {
      expect(cellsOf(name).length).toBeGreaterThan(0);
    });
  };

  it("sends exactly the picked hours, then shows them as on their way", async () => {
    const bodies: Schemas["HourSyncRequest"][] = [];
    server.use(
      http.post<never, Schemas["HourSyncRequest"]>(`${API}/data-health/sync-hours`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ status: "queued" }, { status: 202 });
      }),
    );
    const user = userEvent.setup();
    await mount();
    await ready("LT Google US");
    expect(screen.getByRole("button", { name: "Đồng bộ giờ đã chọn" })).toBeDisabled();
    const google = cellsOf("LT Google US")[0] as HTMLElement;
    const meta = cellsOf("LT Games VN 01")[0] as HTMLElement;
    const extra = cellsOf("LT Games VN 01")[1] as HTMLElement;
    await user.click(google);
    await user.click(meta);
    await user.click(extra);
    await user.click(extra);
    expect(google).toHaveAttribute("aria-pressed", "true");
    expect(extra).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Đã chọn 2 giờ")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Đồng bộ 2 giờ" }));
    expect(await screen.findByText(/^Đã gửi lệnh đồng bộ 2 giờ/)).toBeInTheDocument();
    // LT Games VN 01 waits for a rate limit in the mock data.
    expect(await screen.findByText(/^1 Ad Account đang bị giới hạn tần suất/)).toBeInTheDocument();
    expect(bodies).toHaveLength(1);
    const items = bodies[0]?.items ?? [];
    expect(items.map((item) => [item.ad_account_id.slice(-1), item.hours.length]).sort()).toEqual([
      ["1", 1],
      ["4", 1],
    ]);
    expect(rowOf("LT Google US").querySelectorAll("[data-sent]")).toHaveLength(1);
    expect(screen.getByText("Đang chờ số của 2 giờ vừa gửi lệnh")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Đồng bộ giờ đã chọn" })).toBeDisabled();
  });

  it("picks and drops every open hour of an Ad Account from its count", async () => {
    const user = userEvent.setup();
    await mount();
    await ready("LT Games VN 01");
    const count = cellsOf("LT Games VN 01").length;
    const all = within(rowOf("LT Games VN 01")).getByRole("button", { name: /Chọn mọi giờ/ });
    await user.click(all);
    expect(screen.getByText(`Đã chọn ${String(count)} giờ`)).toBeInTheDocument();
    await user.click(all);
    expect(screen.getByText(/^Bấm vào ô chưa ok/)).toBeInTheDocument();
    await user.click(all);
    await user.click(screen.getByRole("button", { name: "Bỏ chọn" }));
    expect(screen.getByText(/^Bấm vào ô chưa ok/)).toBeInTheDocument();
  });

  it("offers no hour of an Ad Account whose credential is broken", async () => {
    await mount();
    await ready("LT Google US");
    expect(within(rowOf("LT Google VN")).queryAllByRole("button")).toHaveLength(0);
  });

  it("keeps the selection and says why when the request is refused", async () => {
    server.use(
      http.post(`${API}/data-health/sync-hours`, () =>
        HttpResponse.json({ code: "PERMISSION_DENIED", params: {} }, { status: 403 }),
      ),
    );
    const user = userEvent.setup();
    await mount();
    await ready("LT Google US");
    await user.click(cellsOf("LT Google US")[0] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "Đồng bộ 1 giờ" }));
    expect(await screen.findByText(/^Không đồng bộ được: tài khoản chưa có quyền chạy bù/)).toBeInTheDocument();
    expect(screen.getByText("Đã chọn 1 giờ")).toBeInTheDocument();
  });

  it("reads the lists again on its own until the sent hours are ok", async () => {
    // The last sync is 45 minutes old, so at minute 45 the newest hour turns ok by itself and the count changes.
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-30T09:30:00+07:00") });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await mount();
      await ready("LT Google US");
      const before = cellsOf("LT Google US").length;
      const gap = rowOf("LT Google US").querySelector("[data-status='gap_retrying']") as HTMLElement;
      await user.click(gap);
      await user.click(screen.getByRole("button", { name: "Đồng bộ 1 giờ" }));
      await waitFor(() => {
        expect(rowOf("LT Google US").querySelectorAll("[data-sent]")).toHaveLength(1);
      });
      await vi.advanceTimersByTimeAsync(11_000);
      await waitFor(() => {
        const table = screen.queryByRole("table", { name: /Watermark 48 giờ/ });
        expect(table?.querySelectorAll("[data-sent]")).toHaveLength(0);
      });
      const left = within(screen.getByRole("table", { name: /Watermark 48 giờ/ })).queryByText("LT Google US");
      expect(left === null ? 0 : cellsOf("LT Google US").length).toBe(before - 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("late Ad Accounts", () => {
  it("lists only the late ones and still counts all of them in the summary", async () => {
    serveFreshness([syncedNow(1, "LT Games VN 01", 2), syncedNow(2, "LT Games SEA", 300)]);
    await mount("/health?platform=meta");
    const table = await screen.findByRole("table", { name: /đồng bộ trễ hoặc còn giờ/ });
    await waitFor(() => {
      expect(within(table).getByText("LT Games SEA")).toBeInTheDocument();
    });
    expect(within(table).queryByText("LT Games VN 01")).not.toBeInTheDocument();
    expect(screen.getByText("1 / 2 tài khoản")).toBeInTheDocument();
    expect(screen.queryByText("Trễ nhất")).not.toBeInTheDocument();
  });

  it("calls an inactive Ad Account stopped, not late, and says the heatmap leaves it out", async () => {
    const stopped = { ...syncedNow(2, "LT Games SEA 02", 8000), latest_ok_date: "2026-12-01", latest_ok_hour: 5 };
    serveFreshness([syncedNow(1, "LT Games VN 01", 2), stopped]);
    const account = (n: number, name: string, status: Schemas["AdAccount"]["platform_status"]) => ({
      id: `5a1f0000-0000-4000-8000-00000000000${String(n)}`,
      platform: "meta",
      external_id: `ext_${String(n)}`,
      name,
      currency: "VND",
      timezone: "Asia/Ho_Chi_Minh",
      is_tracked: true,
      credential_id: null,
      last_seen_spend_at: null,
      platform_status: status,
      platform_status_reason: null,
      status_checked_at: null,
    });
    const gap: Schemas["Gap"] = {
      platform: "meta",
      ad_account_id: stopped.ad_account_id,
      ad_account_name: stopped.ad_account_name,
      reporting_date: "2026-12-01",
      reporting_hour: 6,
      kind: "delivery",
      status: "gap_retrying",
      last_synced_at: null,
    };
    server.use(
      http.get(`${API}/ad-accounts`, () =>
        HttpResponse.json({
          ...emptyPage,
          items: [account(1, "LT Games VN 01", "active"), account(2, "LT Games SEA 02", "inactive")],
        }),
      ),
      http.get(`${API}/data-health/gaps`, () => HttpResponse.json({ ...emptyPage, items: [gap] })),
    );
    await mount("/health?platform=meta");
    const table = await screen.findByRole("table", { name: /đồng bộ trễ hoặc còn giờ/ });
    const state = await within(table).findByText("Ngừng kéo: account ngừng hoạt động");
    expect(state.closest("tr")).toHaveTextContent("LT Games SEA 02");
    expect(within(table).queryByText("Rất trễ")).not.toBeInTheDocument();
    expect(screen.getByText("1 / 1 tài khoản")).toBeInTheDocument();
    expect(screen.getByText(/^1 Ad Account ngừng hoạt động còn gap cũ hơn 48 giờ/)).toBeInTheDocument();
    expect(screen.getByText(/gap cũ không tự hết/)).toBeInTheDocument();
  });

  it("says so when nothing is late and no hour is missing", async () => {
    serveFreshness([syncedNow(1, "LT Games VN 01", 2), syncedNow(2, "LT Games SEA", 2)]);
    await mount("/health?platform=meta");
    expect(await screen.findByText("Không có Ad Account nào trễ hay còn gap")).toBeInTheDocument();
    expect(screen.getByText("Không có giờ nào cần chú ý")).toBeInTheDocument();
  });
});

describe("global filters", () => {
  it("limits holds, gaps and accounts to the selected Ad Platform", async () => {
    await mount("/health?platform=meta");
    await waitFor(() => {
      expect(within(stripCell("gap")).getByText("3")).toBeInTheDocument();
    });
    expect(within(stripCell("anomaly")).getByText("1")).toBeInTheDocument();
    await waitFor(() => {
      expect(
        within(screen.getByRole("table", { name: /Watermark 48 giờ/ })).getAllByTestId("heatmap-row"),
      ).toHaveLength(2);
    });
  });
});

const META_ACCOUNT = "5a1f0000-0000-4000-8000-000000000001";

const makeGapItem = (hoursAgo: number) => {
  const shifted = new Date(Math.floor((Date.now() + 7 * 3_600_000) / 3_600_000) * 3_600_000 - hoursAgo * 3_600_000);
  return {
    platform: "meta",
    ad_account_id: META_ACCOUNT,
    ad_account_name: "LT Games VN 01",
    reporting_date: shifted.toISOString().slice(0, 10),
    reporting_hour: shifted.getUTCHours(),
    kind: "delivery",
    status: "pending",
    last_synced_at: null,
  };
};

const makeHoldItem = (n: number) => ({
  ...makeGapItem(n),
  id: `c0de0000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  rule: "SPEND_SPIKE",
  observed: "10.0000",
  baseline: "1.0000",
  status: "open",
  resolved_by: null,
  created_at: new Date().toISOString(),
});

describe("paging", () => {
  it("follows next_cursor so the table and the heatmap cover every page", async () => {
    const cursors: (string | null)[] = [];
    server.use(
      http.get(`${API}/data-health/freshness`, () => HttpResponse.json(emptyPage)),
      http.get(`${API}/data-health/gaps`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        cursors.push(cursor);
        return cursor === null
          ? HttpResponse.json({ items: [makeGapItem(1), makeGapItem(2)], next_cursor: "page-2" })
          : HttpResponse.json({ items: [makeGapItem(3)], next_cursor: null });
      }),
    );
    await mount();
    await waitFor(() => {
      expect(cursors).toContain("page-2");
    });
    await waitFor(() => {
      expect(
        screen.getByRole("table", { name: /Watermark 48 giờ/ }).querySelectorAll("[data-status='pending']"),
      ).toHaveLength(3);
    });
  });

  it("shows the exact totals in the strip and the tabs when the table hits the page cap", async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(
      summaryOf({ gap: 500, untracked_account: 7 }),
      http.get(`${API}/data-health/gaps`, () => {
        calls += 1;
        return HttpResponse.json({ items: [makeGapItem(calls % 40)], next_cursor: `page-${String(calls + 1)}` });
      }),
      http.get(`${API}/data-health/anomaly-holds`, () => HttpResponse.json(emptyPage)),
      http.get(`${API}/data-health/alerts`, () => HttpResponse.json(emptyPage)),
    );
    await mount();
    expect(
      await screen.findByText(`Bảng chỉ tải ${String(MAX_PAGES)} trên tổng số 507 cảnh báo đang mở`),
    ).toBeInTheDocument();
    expect(calls).toBe(MAX_PAGES);
    expect(within(stripCell("gap")).getByText("500")).toBeInTheDocument();
    expectOk("fx_provisional");
    expect(screen.getByRole("tab", { name: /Tất cả/ })).toHaveTextContent("507");
    expect(screen.getByRole("tab", { name: /Gap/ })).toHaveTextContent("500");
    await user.click(screen.getByRole("tab", { name: /Untracked/ }));
    expect(await screen.findByText("Chưa tải được cảnh báo loại này")).toBeInTheDocument();
  });
});

describe("alerts without a platform filter", () => {
  it("filters platform-tagged alerts on the client and says which signals stay global", async () => {
    await mount("/health?platform=meta");
    await waitFor(() => {
      expect(within(stripCell("orphan_campaign")).getByText("2")).toBeInTheDocument();
    });
    expectOk("untracked_account");
    expect(screen.getByText(/không lọc theo Ad Platform/)).toBeInTheDocument();
  });

  it("chooses the Ad Platform on the page and keeps it in the URL", async () => {
    const user = userEvent.setup();
    const router = await mount();
    await waitForRows();
    const picker = screen.getByRole("combobox", { name: /Ad Platform|Nền tảng/ });
    await user.selectOptions(picker, "meta");
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ platform: "meta" });
    });
    await waitFor(() => {
      expect(within(stripCell("gap")).getByText("3")).toBeInTheDocument();
    });
    expect(screen.getByText(/không lọc theo Ad Platform/)).toBeInTheDocument();
  });

  it("does not show the note when no Ad Platform is selected", async () => {
    await mount();
    await waitForRows();
    expect(screen.queryByText(/không lọc theo Ad Platform/)).not.toBeInTheDocument();
  });
});

describe("alert table paging", () => {
  it("goes back to the first page when a signal is picked from the strip", async () => {
    const user = userEvent.setup();
    server.use(
      http.get(`${API}/data-health/gaps`, () =>
        HttpResponse.json({ items: Array.from({ length: 20 }, (_, i) => makeGapItem(i)), next_cursor: null }),
      ),
      http.get(`${API}/data-health/anomaly-holds`, () =>
        HttpResponse.json({ items: Array.from({ length: 20 }, (_, i) => makeHoldItem(i + 1)), next_cursor: null }),
      ),
    );
    await mount();
    await waitForRows();
    await user.click(within(stripCell("gap")).getByRole("button"));
    await user.click(screen.getByRole("button", { name: "Sau" }));
    expect(screen.getByText("16–20 / 20")).toBeInTheDocument();
    await user.click(within(stripCell("anomaly")).getByRole("button"));
    expect(screen.getByText("1–15 / 20")).toBeInTheDocument();
  });
});

describe("page meta", () => {
  it("states the window of each panel instead of a single 48h window", async () => {
    await mount();
    expect(screen.getByText("Cảnh báo đang mở · Gap trong 7 ngày")).toBeInTheDocument();
    expect(screen.getByText("Heatmap 48 giờ · UTC+7")).toBeInTheDocument();
    expect(screen.queryByText("48 giờ gần nhất · UTC+7")).not.toBeInTheDocument();
  });
});

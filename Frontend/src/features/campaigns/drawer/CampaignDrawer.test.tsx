import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { APPS, CAMPAIGNS } from "../../../app/mocks/fixtures";
import { LISTING_RANGE, resolveRange } from "../../../components/filters";
import { formatUsd } from "../../../components/format";
import { mountApp, setupMockServer } from "../../testing/mountApp";
import { buildCountryReport } from "../mocks/countries";
import { buildDailyReport } from "../mocks/daily";
import { findCampaign } from "../mocks/detail";

import type { DailyReport } from "../api";

const server = setupMockServer();

const WINNER_ID = "5e9d0c00-0000-4000-8000-000000000001";
const WINNER_NAME = "BJ_AND_US_ROAS_Fail-Hook_v2_2026-11-04";
const PENDING = { pending: true, value: null };

const campaignTable = async (): Promise<HTMLElement> => {
  const element = await screen.findByRole("table", { name: "Danh sách Campaign" });
  await waitFor(() => {
    expect(within(element).queryAllByTestId("skeleton-row")).toHaveLength(0);
  });
  return element;
};

const firstRow = async (): Promise<HTMLElement> => within(await campaignTable()).getAllByRole("row")[1] as HTMLElement;

const winnerRow = () => {
  const row = findCampaign(WINNER_ID);
  if (row === undefined) throw new Error("missing fixture campaign");
  return row;
};

const winnerReport = (): DailyReport => {
  const { from, to } = resolveRange(LISTING_RANGE);
  return buildDailyReport(winnerRow(), from, to);
};

describe("CampaignDrawer", () => {
  it("opens from a row click, keeps the filters and puts the Campaign in the URL", async () => {
    const user = userEvent.setup();
    const router = await mountApp("/campaigns?os=android");
    const row = await firstRow();
    await user.click(within(row).getAllByRole("cell")[2] as HTMLElement);
    const drawer = await screen.findByRole("dialog", { name: WINNER_NAME });
    expect(router.state.location.pathname).toBe("/campaigns");
    expect(router.state.location.search).toMatchObject({ os: "android", campaign: WINNER_ID });
    expect(within(drawer).getByRole("link", { name: "Mở trang đầy đủ" })).toHaveAttribute(
      "href",
      `/campaigns/${WINNER_ID}?os=android`,
    );
    expect(await within(drawer).findByTestId("kpi-spend")).toHaveTextContent("$");
  });

  it("opens from Enter on a focused row and closes with Escape", async () => {
    const user = userEvent.setup();
    const router = await mountApp("/campaigns");
    const row = await firstRow();
    row.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog", { name: WINNER_NAME })).toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({ campaign: WINNER_ID });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(router.state.location.search).not.toHaveProperty("campaign");
  });

  it("opens straight from a shared link", async () => {
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    expect(await screen.findByRole("dialog", { name: WINNER_NAME })).toBeInTheDocument();
  });

  it("says why IAP and Sub read as zero when the App has no Monetization", async () => {
    server.use(
      http.get("*/api/v1/apps", () =>
        HttpResponse.json({ items: APPS.map((app) => ({ ...app, monetization: null })), next_cursor: null }),
      ),
    );
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    const drawer = await screen.findByRole("dialog", { name: WINNER_NAME });
    expect(await within(drawer).findByRole("note")).toHaveTextContent("chưa đặt Monetization");
  });

  it("shows no such note once the App has a Monetization", async () => {
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    const drawer = await screen.findByRole("dialog", { name: WINNER_NAME });
    await within(drawer).findByTestId("kpi-spend");
    expect(within(drawer).queryByText(/chưa đặt Monetization/)).not.toBeInTheDocument();
  });

  it.each([
    { platform: "meta", name: "Meta", tip: "Số Meta báo (click-through và view-through), chỉ để đối chiếu với Adjust" },
    { platform: "google", name: "Google", tip: "Số Google báo, chỉ để đối chiếu với Adjust" },
    { platform: "tiktok", name: "TikTok", tip: "Số TikTok báo, chỉ để đối chiếu với Adjust" },
  ])("names $name on the platform-reported Installs of its Campaign", async ({ platform, name, tip }) => {
    const user = userEvent.setup();
    const row = CAMPAIGNS.find((campaign) => campaign.platform === platform);
    if (row === undefined) throw new Error(`missing ${platform} fixture campaign`);
    await mountApp(`/campaigns?campaign=${row.id}`);
    const drawer = await screen.findByRole("dialog", { name: row.name });
    const installs = await within(drawer).findByTestId("delivery-platformInstalls");
    await waitFor(() => {
      expect(installs).toHaveTextContent(`Installs (${name})`);
    });
    expect(within(installs).getByRole("img", { name: tip })).toBeInTheDocument();
    await user.click(within(drawer).getByRole("tab", { name: "Chi tiết" }));
    const table = await within(drawer).findByRole("table", { name: /theo quốc gia/ });
    expect(within(table).getByRole("columnheader", { name: new RegExp(`${name} báo`) })).toBeInTheDocument();
  });

  it("says the Ad Platform has not reported Installs when they are Pending", async () => {
    const user = userEvent.setup();
    const row = CAMPAIGNS.find((campaign) => campaign.platform === "google");
    if (row === undefined) throw new Error("missing google fixture campaign");
    const { from, to } = resolveRange(LISTING_RANGE);
    const report = buildDailyReport(row, from, to);
    server.use(
      http.get("*/api/v1/campaigns/:id/daily", () =>
        HttpResponse.json({ ...report, totals: { ...report.totals, platform_installs: PENDING } }),
      ),
    );
    await mountApp(`/campaigns?campaign=${row.id}`);
    const installs = await screen.findByTestId("delivery-platformInstalls");
    await waitFor(() => {
      expect(installs).toHaveTextContent("Installs (Google)");
    });
    await user.hover(within(installs).getByText("—"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Chưa có số Google báo");
  });

  it("names no platform while the Campaign itself has not loaded", async () => {
    server.use(
      http.get("*/api/v1/campaigns/:id", () =>
        HttpResponse.json({ code: "MOCK_FORCED_ERROR", params: {} }, { status: 500 }),
      ),
    );
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    expect(await screen.findByTestId("delivery-platformInstalls")).toHaveTextContent("Installs (Ad Platform)");
  });

  it("switches to the detail tab with a pinned total row, the top Spend day first and a date sort", async () => {
    const user = userEvent.setup();
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    const drawer = await screen.findByRole("dialog", { name: WINNER_NAME });
    await user.click(within(drawer).getByRole("tab", { name: "Chi tiết" }));
    const table = await within(drawer).findByRole("table", { name: /Số liệu theo ngày của Campaign/ });
    const total = within(table).getByTestId("total-row");
    expect(total).toHaveTextContent("Tổng");
    const dates = (): string[] =>
      within(table)
        .getAllByRole("row")
        .filter((row) => row.closest("tbody") !== null)
        .map((row) => within(row).getAllByRole("rowheader")[0]?.textContent ?? "");
    const label = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    const report = winnerReport();
    expect(dates().length).toBeGreaterThan(1);
    expect(dates().length).toBeLessThanOrEqual(10);
    const topSpend = [...report.days].sort((left, right) => Number(right.spend) - Number(left.spend))[0]?.date ?? "";
    expect(dates()[0]).toBe(label(topSpend));
    await user.click(within(table).getByRole("button", { name: "Sắp xếp theo Ngày" }));
    const newest = report.days[report.days.length - 1]?.date ?? "";
    expect(dates()[0]).toBe(label(newest));
    expect(within(table).getByRole("columnheader", { name: /Ngày/ })).toHaveAttribute("aria-sort", "descending");
    expect(within(drawer).getByRole("heading", { name: "Cohort ROAS" })).toBeInTheDocument();
  });

  it("shows a dash, never zero, for Pending revenue and ROAS", async () => {
    const report = winnerReport();
    const pendingSplit = { ad: PENDING, iap: PENDING, sub: PENDING, counted: PENDING };
    server.use(
      http.get("*/api/v1/campaigns/:id/daily", () =>
        HttpResponse.json({ ...report, totals: { ...report.totals, revenue_d0: pendingSplit, roas_d0: pendingSplit } }),
      ),
    );
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    const roas = await screen.findByTestId("kpi-roas-d0");
    expect(within(roas).getAllByText("—").length).toBeGreaterThanOrEqual(4);
    expect(roas).not.toHaveTextContent(/\b0(\.0)?%/);
    expect(screen.getByTestId("kpi-revenue-d0")).not.toHaveTextContent("$0");
  });

  it("splits the revenue at D0, D3 and Dn and says how many install days D3 covers", async () => {
    const report = winnerReport();
    const d3 = report.cohort_ages.find((found) => found.age === "d3");
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    const row = await screen.findByTestId("mix-d3");
    expect(row).toHaveTextContent(`${String(d3?.install_days)} ngày install đã đủ tuổi`);
    expect(row).toHaveTextContent(formatUsd(d3?.revenue.counted.value ?? ""));
    expect(screen.getByTestId("mix-d0")).toHaveTextContent("$");
    expect(screen.getByTestId("mix-dn")).toHaveTextContent("Dn · ");
  });

  it("shows D3 as waiting, never zero, while no install day has reached it", async () => {
    const report = winnerReport();
    server.use(
      http.get("*/api/v1/campaigns/:id/daily", () =>
        HttpResponse.json({ ...report, cohort_ages: report.cohort_ages.filter((found) => found.age === "d0") }),
      ),
    );
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    const row = await screen.findByTestId("mix-d3");
    expect(row).toHaveTextContent("Chưa có ngày install nào đủ D3");
    expect(row).not.toHaveTextContent("$");
  });

  it("shows an error for the daily block only and recovers on retry", async () => {
    const user = userEvent.setup();
    let fail = true;
    const report = winnerReport();
    server.use(
      http.get("*/api/v1/campaigns/:id/daily", () =>
        fail
          ? HttpResponse.json({ code: "MOCK_FORCED_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json(report),
      ),
    );
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    const drawer = await screen.findByRole("dialog", { name: WINNER_NAME });
    const alert = await within(drawer).findByRole("alert", {}, { timeout: 4000 });
    expect(alert).toHaveTextContent("Không tải được số liệu theo ngày");
    expect(within(drawer).getByText("Đánh giá")).toBeInTheDocument();
    fail = false;
    await user.click(within(alert).getByRole("button", { name: "Thử lại" }));
    expect(await within(drawer).findByTestId("kpi-spend")).toBeInTheDocument();
  });

  it("explains a Campaign outside the App Scope", async () => {
    await mountApp("/campaigns?campaign=5e9d0c00-0000-4000-8000-0000000000ff");
    const drawer = await screen.findByRole("dialog");
    expect(await within(drawer).findByText("Không tìm thấy Campaign")).toBeInTheDocument();
    expect(within(drawer).queryByRole("tab")).not.toBeInTheDocument();
  });

  it("suggests another range when the Campaign has no Delivery", async () => {
    const report = winnerReport();
    server.use(
      http.get("*/api/v1/campaigns/:id/daily", () => HttpResponse.json({ ...report, days: [] })),
      http.get("*/api/v1/campaigns/:id/countries", () =>
        HttpResponse.json({
          from: report.from,
          to: report.to,
          freshness: report.freshness,
          delivery_coverage: { active_days: 0, missing_days: [], blocked_by: null },
          totals: buildCountryReport(winnerRow()).totals,
          rows: [],
        }),
      ),
    );
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    expect(await screen.findByText("Không có Delivery trong khoảng này")).toBeInTheDocument();
    expect(await screen.findByText("Chưa có dữ liệu theo quốc gia")).toBeInTheDocument();
  });

  it("lists the top countries by Spend with Vietnamese names and the unknown country", async () => {
    const user = userEvent.setup();
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    const drawer = await screen.findByRole("dialog", { name: WINNER_NAME });
    const top = await within(drawer).findByRole("table", { name: "5 quốc gia Spend cao nhất" });
    const rows = within(top).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent("US");
    expect(rows[0]).toHaveTextContent("Hoa Kỳ");
    await user.click(within(drawer).getByRole("button", { name: "Xem đủ 10 quốc gia" }));
    const full = await within(drawer).findByRole("table", { name: /^Số liệu theo quốc gia, sắp theo/ });
    expect(within(full).getByText("Không xác định")).toBeInTheDocument();
  });

  it("shows Spend by country as waiting, not $0, until Meta sends it, while Adjust installs already show", async () => {
    const report = buildCountryReport(winnerRow());
    const waiting = <T extends (typeof report)["totals"]>(figures: T): T => ({
      ...figures,
      spend: PENDING,
      impressions: PENDING,
      link_clicks: PENDING,
      cpm: PENDING,
      ctr: PENDING,
      cpi: PENDING,
      roas_d0: { ad: PENDING, iap: PENDING, sub: PENDING, counted: PENDING },
      roas_dn: { ad: PENDING, iap: PENDING, sub: PENDING, counted: PENDING },
    });
    server.use(
      http.get("*/api/v1/campaigns/:id/countries", () =>
        HttpResponse.json({
          ...report,
          delivery_coverage: { active_days: 1, missing_days: [report.to], blocked_by: null },
          totals: waiting(report.totals),
          rows: report.rows.map(waiting),
        }),
      ),
    );
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    const drawer = await screen.findByRole("dialog", { name: WINNER_NAME });
    const top = await within(drawer).findByRole("table", { name: "5 quốc gia Spend cao nhất" });
    expect(within(drawer).getByRole("note")).toHaveTextContent("Chưa có Spend theo quốc gia");
    const first = within(top).getAllByRole("row")[1] as HTMLElement;
    expect(first).not.toHaveTextContent("$");
    expect(first).not.toHaveTextContent("%");
    expect(within(first).getAllByText("Pending").length).toBeGreaterThan(0);
  });

  it("keeps the Spend of the days that are in and names the missing ones with the reason", async () => {
    const report = buildCountryReport(winnerRow());
    const [first, ...others] = report.rows;
    if (first === undefined) throw new Error("missing fixture country");
    const installsOnly = { ...first, country_code: "NG", spend: PENDING };
    server.use(
      http.get("*/api/v1/campaigns/:id/countries", () =>
        HttpResponse.json({
          ...report,
          delivery_coverage: {
            active_days: 7,
            missing_days: ["2026-12-26", "2026-12-27", "2026-12-28"],
            blocked_by: "untracked",
          },
          rows: [first, ...others.slice(0, 2), installsOnly],
        }),
      ),
    );
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    const drawer = await screen.findByRole("dialog", { name: WINNER_NAME });
    const top = await within(drawer).findByRole("table", { name: "4 quốc gia Spend cao nhất" });
    const note = within(drawer).getByRole("note");
    expect(note).toHaveTextContent("mới có 4/7 ngày, thiếu 26/12–28/12.");
    expect(note).toHaveTextContent("Ad Account của Campaign đang tắt theo dõi");
    const rows = within(top).getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent(/Hoa Kỳ.*\$.*81\.[0-9]%/);
    expect(rows[3]).toHaveTextContent("NG");
    expect(rows[3]).not.toHaveTextContent("$");
  });

  it("closes on browser Back and reopens on the overview tab", async () => {
    const user = userEvent.setup();
    const router = await mountApp("/campaigns");
    await user.click(within(await firstRow()).getAllByRole("cell")[2] as HTMLElement);
    const drawer = await screen.findByRole("dialog", { name: WINNER_NAME });
    await user.click(within(drawer).getByRole("tab", { name: "Chi tiết" }));
    router.history.back();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    await user.click(within(await firstRow()).getAllByRole("cell")[2] as HTMLElement);
    const reopened = await screen.findByRole("dialog", { name: WINNER_NAME });
    expect(within(reopened).getByRole("tab", { name: "Tổng quan" })).toHaveAttribute("aria-selected", "true");
  });

  it("retries the country block on its own", async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(
      http.get("*/api/v1/campaigns/:id/countries", () =>
        fail
          ? HttpResponse.json({ code: "MOCK_FORCED_ERROR", params: {} }, { status: 500 })
          : HttpResponse.json(buildCountryReport(winnerRow())),
      ),
    );
    await mountApp(`/campaigns?campaign=${WINNER_ID}`);
    const drawer = await screen.findByRole("dialog", { name: WINNER_NAME });
    const alert = await within(drawer).findByRole("alert", {}, { timeout: 4000 });
    expect(alert).toHaveTextContent("Không tải được số liệu theo quốc gia");
    expect(within(drawer).getByTestId("kpi-spend")).toBeInTheDocument();
    fail = false;
    await user.click(within(alert).getByRole("button", { name: "Thử lại" }));
    expect(await within(drawer).findByRole("table", { name: "5 quốc gia Spend cao nhất" })).toBeInTheDocument();
  });
});

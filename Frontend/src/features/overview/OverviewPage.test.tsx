import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mountApp, setupMockServer } from "../testing/mountApp";

const server = setupMockServer();

const kpi = (key: string): HTMLElement => screen.getByTestId(`kpi-${key}`);

describe("OverviewPage", () => {
  it("shows the six KPIs from the overview endpoint", async () => {
    await mountApp("/");
    await waitFor(() => {
      expect(within(kpi("spend")).getByText("$412,860")).toBeInTheDocument();
    });
    expect(within(kpi("installs")).getByText("286,104")).toBeInTheDocument();
    expect(within(kpi("cpi")).getByText("$1.44")).toBeInTheDocument();
    expect(within(kpi("roasD7")).getByText("48.6%")).toBeInTheDocument();
    expect(within(kpi("winners")).getByText("37")).toBeInTheDocument();
    expect(within(kpi("dataTrust")).getByText("93")).toBeInTheDocument();
  });

  it("shows a dash with a Pending label for Pending metrics and never a zero", async () => {
    await mountApp("/?app=7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b13&os=ios");
    await waitFor(() => {
      expect(within(kpi("installs")).getByText("Pending")).toBeInTheDocument();
    });
    for (const key of ["installs", "cpi", "roasD7"]) {
      expect(within(kpi(key)).getByText("—")).toBeInTheDocument();
      expect(kpi(key)).not.toHaveTextContent(/\b0\b/);
    }
  });

  it("shows a dash, never zero, when no Data Trust is known yet", async () => {
    server.use(
      http.get("*/api/v1/overview", () =>
        HttpResponse.json({
          kpis: {
            spend: "120.0000",
            installs: { pending: false, value: "10" },
            cpi: { pending: false, value: "12.0" },
            roas_d7: { pending: false, value: "0.4" },
            winners: 0,
            data_trust: null,
          },
          daily: [],
          by_platform: [],
          recent_label_changes: [],
        }),
      ),
    );
    await mountApp("/");
    await waitFor(() => {
      expect(within(kpi("spend")).getByText("$120")).toBeInTheDocument();
    });
    expect(within(kpi("dataTrust")).getByText("—")).toBeInTheDocument();
    expect(kpi("dataTrust")).not.toHaveTextContent(/\b0\b/);
  });

  it("shows the known part of a Pending total and marks it as incomplete", async () => {
    server.use(
      http.get("*/api/v1/overview", () =>
        HttpResponse.json({
          kpis: {
            spend: "120.0000",
            installs: { pending: true, value: "60" },
            cpi: { pending: true, value: "2.0" },
            roas_d7: { pending: true, value: null },
            winners: 0,
            data_trust: "81",
          },
          daily: [],
          by_platform: [],
          recent_label_changes: [],
        }),
      ),
    );
    await mountApp("/");
    await waitFor(() => {
      expect(within(kpi("installs")).getByText("60")).toBeInTheDocument();
    });
    expect(within(kpi("installs")).getByText("Chưa đủ")).toBeInTheDocument();
    expect(within(kpi("cpi")).getByText("Chưa đủ")).toBeInTheDocument();
    expect(within(kpi("roasD7")).getByText("—")).toBeInTheDocument();
    expect(within(kpi("roasD7")).queryByText("Chưa đủ")).not.toBeInTheDocument();
  });

  it("shows NULL, not Pending, for a ratio whose denominator is zero", async () => {
    server.use(
      http.get("*/api/v1/overview", () =>
        HttpResponse.json({
          kpis: {
            spend: "120.0000",
            installs: { pending: false, value: "0" },
            cpi: { pending: false, value: null },
            roas_d7: { pending: false, value: null },
            winners: 0,
            data_trust: "90",
          },
          daily: [],
          by_platform: [],
          recent_label_changes: [],
        }),
      ),
    );
    await mountApp("/");
    await waitFor(() => {
      expect(within(kpi("cpi")).getByText("N/A")).toBeInTheDocument();
    });
    expect(within(kpi("roasD7")).getByText("N/A")).toBeInTheDocument();
    expect(within(kpi("cpi")).queryByText("Pending")).not.toBeInTheDocument();
    expect(within(kpi("installs")).getByText("0")).toBeInTheDocument();
  });

  it("renders the Spend and ROAS D7 chart with a table alternative and a shaded immature window", async () => {
    await mountApp("/");
    const chart = await screen.findByRole("img", { name: "Biểu đồ Spend và ROAS D7 theo ngày" });
    expect(chart).toBeInTheDocument();
    expect(screen.getAllByTestId("bar-spend").length).toBeGreaterThan(20);
    expect(screen.getAllByTestId("chart-shade").length).toBe(1);
    const table = screen.getByRole("table", { name: "Biểu đồ Spend và ROAS D7 theo ngày" });
    expect(within(table).getAllByText("Pending").length).toBe(5);
  });

  it("shows the Spend of each ad platform under the KPIs, highest first, without a heading of its own", async () => {
    await mountApp("/");
    const list = await screen.findByRole("list", { name: "Spend theo nền tảng quảng cáo" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Meta");
    expect(rows[0]).toHaveTextContent("46.0%");
    expect(screen.getAllByTestId("platform-block")).toHaveLength(50);
    const titles = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(titles).toEqual(["Spend & ROAS D7", "Đổi Label gần đây"]);
  });

  it("lists the label changes as a table with a column for each fact", async () => {
    await mountApp("/");
    const table = await screen.findByRole("table", { name: "Campaign và Creative đổi Label gần đây" });
    await within(table).findByRole("link", { name: "SM_AND_T1_tCPI_Satisfying_v3_2026-12-01" });
    const headers = within(table).getAllByRole("columnheader");
    expect(headers.map((header) => header.textContent)).toEqual(["Tên", "Cấp", "Label", "Ngày"]);
  });

  it("links recent campaign label changes to the campaign detail page", async () => {
    const user = userEvent.setup();
    const router = await mountApp("/");
    const link = await screen.findByRole("link", { name: "SM_AND_T1_tCPI_Satisfying_v3_2026-12-01" });
    await user.click(link);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/campaigns/5e9d0c00-0000-4000-8000-000000000003");
    });
  });

  it("shows loading placeholders before data arrives", async () => {
    server.use(
      http.get("*/api/v1/overview", async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        return HttpResponse.json({ kpis: {}, daily: [], by_platform: [], recent_label_changes: [] });
      }),
    );
    await mountApp("/");
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
  });

  it("shows an error state with retry when the overview request fails", async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(
      http.get("*/api/v1/overview", () => {
        calls += 1;
        return HttpResponse.json({ code: "ANALYTICS_UNAVAILABLE", params: {} }, { status: 503 });
      }),
    );
    await mountApp("/");
    const retry = await screen.findAllByRole("button", { name: "Thử lại" }, { timeout: 4000 });
    const before = calls;
    await user.click(retry[0] as HTMLElement);
    await waitFor(() => {
      expect(calls).toBeGreaterThan(before);
    });
  });

  it("shows empty states when the period has no data", async () => {
    server.use(
      http.get("*/api/v1/overview", () =>
        HttpResponse.json({
          kpis: {
            spend: "0.0000",
            installs: { pending: false, value: "0" },
            cpi: { pending: true, value: null },
            roas_d7: { pending: true, value: null },
            winners: 0,
            data_trust: "0",
          },
          daily: [],
          by_platform: [],
          recent_label_changes: [],
        }),
      ),
    );
    await mountApp("/");
    expect(await screen.findByText("Chưa có thay đổi Label")).toBeInTheDocument();
    expect(screen.getByText("Chưa có dữ liệu")).toBeInTheDocument();
  });
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { I18nextProvider } from "react-i18next";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { handlers } from "../../app/mocks/handlers";
import { createAppRouter } from "../../app/router";
import { ToastProvider } from "../../components/Toast";
import { i18n } from "../../i18n";
import { buildCreativeCost } from "../attribute-intel/mocks";

import type { CreativeCost } from "../attribute-intel/model";

const READY_APP = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b11";
const SMALL_APP = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b13";
const COST_URL = "*/api/v1/apps/:id/creative-cost";

const server = setupServer(...handlers);
beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.events.removeAllListeners();
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

const noLift = () => [
  http.get("*/api/v1/insights", () => HttpResponse.json({ items: [], next_cursor: null })),
  http.get("*/api/v1/lift", () => HttpResponse.json({ items: [] })),
];

const answerWith = (change: (data: CreativeCost) => CreativeCost) =>
  http.get(COST_URL, ({ request }) =>
    HttpResponse.json(change(buildCreativeCost(0, new URL(request.url).searchParams))),
  );

const mount = async (url: string) => {
  const router = createAppRouter({ initialEntries: [url] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  );
  await screen.findByRole("heading", { level: 1, name: "Insight" });
  return router;
};

const findPanel = () => screen.findByRole("region", { name: "App này nên làm thêm Creative kiểu nào?" });
const findAnswer = () => screen.findByRole("region", { name: "Kết luận" });
const bodyRows = (table: HTMLElement) => within(table).getAllByRole("row").slice(1);

describe("Insight & Lift tab", () => {
  it("stays hidden while there is no Insight and no Lift", async () => {
    server.use(...noLift());
    await mount(`/insights?app=${READY_APP}`);
    await findAnswer();
    expect(screen.queryByRole("tab", { name: "Insight & Lift" })).not.toBeInTheDocument();
  });

  it("appears once there is something to show and keeps the choice in the URL", async () => {
    const router = await mount("/insights");
    await findPanel();
    await userEvent.click(await screen.findByRole("tab", { name: "Insight & Lift" }));
    expect(await screen.findByRole("region", { name: "Bảng Lift" })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ tab: "lift" });
  });

  it("does not load the comparison again when the tab appears", async () => {
    let calls = 0;
    server.events.on("request:start", ({ request }) => {
      if (request.url.includes("/creative-cost")) calls += 1;
    });
    await mount(`/insights?app=${READY_APP}`);
    await findAnswer();
    await screen.findByRole("tab", { name: "Insight & Lift" });
    expect(calls).toBe(1);
  });

  it("opens the kinds of Creative for a Lift link that has no data", async () => {
    server.use(...noLift());
    await mount("/insights?tab=lift");
    expect(await findPanel()).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Bảng Lift" })).not.toBeInTheDocument();
  });

  it.each(["attributes", "pattern"])("still opens an old link to the %s tab", async (tab) => {
    await mount(`/insights?tab=${tab}`);
    expect(await findPanel()).toBeInTheDocument();
  });
});

describe("kinds of Creative", () => {
  it("asks for an App first and compares once one is chosen", async () => {
    const router = await mount("/insights");
    const panel = await findPanel();
    const picker = within(panel).getByRole("combobox", { name: "App" });
    await within(picker).findAllByRole("option");
    await waitFor(() => {
      expect(within(picker).getAllByRole("option").length).toBeGreaterThan(1);
    });
    await userEvent.selectOptions(picker, READY_APP);
    expect(await findAnswer()).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ app: READY_APP });
  });

  it("names the kinds to make more of and says the CPI is the Ad Platform's own", async () => {
    await mount(`/insights?app=${READY_APP}`);
    const answer = await findAnswer();
    expect(within(answer).getByText("Nên làm thêm")).toBeInTheDocument();
    const named = within(answer).getAllByRole("listitem");
    expect(named.length).toBeLessThanOrEqual(3);
    expect(named[0]).toHaveTextContent(/Rẻ hơn \d+%/);
    expect(within(answer).getByText(/do Meta báo, không phải Adjust, và không cho biết doanh thu/)).toBeInTheDocument();
  });

  it("keeps kinds with too few Creatives behind a button", async () => {
    await mount(`/insights?app=${READY_APP}`);
    const table = await screen.findByRole("table", { name: /so với mức chung của App/ });
    const before = bodyRows(table).length;
    expect(within(table).queryByText("Quá ít Creative")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^Xem thêm \d+ kiểu/ }));
    expect(bodyRows(table).length).toBeGreaterThan(before);
    expect(within(table).getAllByText("Quá ít Creative").length).toBeGreaterThan(0);
  });

  it("opens the Creatives of a kind on the platform being compared", async () => {
    const router = await mount(`/insights?app=${READY_APP}`);
    const table = await screen.findByRole("table", { name: /so với mức chung của App/ });
    const first = buildCreativeCost(0, new URLSearchParams("from=2026-12-18&to=2026-12-31")).groups.find(
      (group) => group.attribute !== "hook_seconds",
    );
    await userEvent.click(bodyRows(table)[0] as HTMLElement);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/creatives");
    });
    expect(router.state.location.search).toMatchObject({
      app: READY_APP,
      platform: "meta",
      attribute: first?.attribute,
      attribute_value: first?.value,
    });
  });

  it("switches the Ad Platform and asks the API for it", async () => {
    const router = await mount(`/insights?app=${READY_APP}`);
    await userEvent.click(await screen.findByRole("button", { name: "TikTok" }));
    expect(await screen.findByText(/do TikTok báo, không phải Adjust/)).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ app: READY_APP, platform: "tiktok" });
  });

  it("explains missing labels and still lists the cheapest Creatives", async () => {
    server.use(
      answerWith((data) => ({
        ...data,
        groups: [],
        coverage: data.coverage.map((entry) => ({ ...entry, labelled: 0 })),
      })),
    );
    await mount(`/insights?app=${READY_APP}`);
    expect(await within(await findAnswer()).findByText(/chưa được gắn nhãn/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByText(/^Chưa so được theo .*Hook type/)).toBeInTheDocument();
    const tiles = screen.getByRole("list", { name: "Creative có CPI thấp nhất" });
    expect(within(tiles).getAllByRole("link").length).toBeGreaterThan(0);
  });

  it("never shows a missing CPI as zero", async () => {
    server.use(
      answerWith((data) => ({
        ...data,
        groups: [],
        creatives: [],
        total: { ...data.total, platform_cpi: { pending: false, value: null } },
      })),
    );
    await mount(`/insights?app=${READY_APP}`);
    const answer = await findAnswer();
    expect(within(answer).getByText(/Meta chưa báo Install nào/)).toBeInTheDocument();
    expect(within(answer).queryByText("$0.00")).not.toBeInTheDocument();
  });

  it("offers the platforms that do have Spend when the filtered one has none", async () => {
    const router = await mount(`/insights?app=${SMALL_APP}&platform=tiktok`);
    expect(await screen.findByText(/chưa có Spend trên TikTok/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Xem Meta" }));
    expect(await findAnswer()).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ app: SMALL_APP, platform: "meta" });
  });

  it("offers another App for one that no longer exists, and a retry when loading fails", async () => {
    server.use(http.get(COST_URL, () => HttpResponse.json({ code: "APP_NOT_FOUND" }, { status: 404 }), { once: true }));
    await mount(`/insights?app=${READY_APP}`);
    expect(await screen.findByText("Không tìm thấy App này")).toBeInTheDocument();
    server.use(
      http.get(COST_URL, () => HttpResponse.json({ code: "INTERNAL_ERROR" }, { status: 500 }), { once: true }),
    );
    await userEvent.selectOptions(within(await findPanel()).getByRole("combobox", { name: "App" }), SMALL_APP);
    await userEvent.click(await screen.findByRole("button", { name: "Thử lại" }));
    expect(await findAnswer()).toBeInTheDocument();
  });
});

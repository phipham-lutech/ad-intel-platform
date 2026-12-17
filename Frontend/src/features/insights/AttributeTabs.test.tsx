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

const READY_APP = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b11";
const SMALL_APP = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b13";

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

const performancePanel = () => screen.getByRole("region", { name: "Attribute Performance" });
const patternPanel = () => screen.getByRole("region", { name: "Winning Pattern" });
const bodyRows = (table: HTMLElement) => within(table).getAllByRole("row").slice(1);

describe("insights tabs", () => {
  it("opens Attribute Performance by default and keeps the chosen tab in the URL", async () => {
    const router = await mount("/insights");
    expect(screen.getByRole("tab", { name: "Attribute Performance" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("tab", { name: "Winning Pattern" }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ tab: "pattern" });
    });
    await userEvent.click(screen.getByRole("tab", { name: "Attribute Performance" }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({});
    });
  });
});

describe("attribute performance tab", () => {
  it("lists the values of the chosen Attribute by Spend with the unknown group last", async () => {
    await mount("/insights");
    const table = await within(performancePanel()).findByRole("table", { name: /Hook type/ });
    const rows = bodyRows(table);
    expect(rows.at(-1)).toHaveTextContent("Chưa xác định");
    expect(rows[0]).toHaveTextContent("Cliffhanger");
    expect(within(table).queryByRole("columnheader", { name: /Hook Rate/ })).not.toBeInTheDocument();
    expect(within(performancePanel()).getByText(/Creative · Spend/)).toBeInTheDocument();
  });

  it("orders Hook Timing bands by time and shows Hook Rate for one Ad Platform", async () => {
    await mount("/insights?platform=meta");
    await within(performancePanel()).findByRole("table", { name: /Hook type/ });
    await userEvent.click(within(performancePanel()).getByRole("button", { name: "Hook Timing" }));
    const table = await within(performancePanel()).findByRole("table", { name: /Hook Timing/ });
    const labels = bodyRows(table).map((row) => within(row).getAllByRole("cell")[0]?.textContent);
    expect(labels).toEqual(["0–1s", "1–2s", "2–3s", "3–5s", "≥ 5s", "Chưa xác định"]);
    expect(within(table).getByRole("columnheader", { name: /Hook Rate/ })).toBeInTheDocument();
  });

  it("opens the Creatives list filtered to the clicked value", async () => {
    const router = await mount("/insights?app=" + READY_APP);
    const table = await within(performancePanel()).findByRole("table", { name: /Hook type/ });
    await userEvent.click(within(table).getByText("Cliffhanger"));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/creatives");
    });
    expect(router.state.location.search).toMatchObject({
      app: READY_APP,
      attribute: "hook_type",
      attribute_value: "cliffhanger",
    });
  });

  it("shows a retryable error when the numbers fail to load", async () => {
    server.use(
      http.get("*/api/v1/creative-attributes/performance", () =>
        HttpResponse.json({ code: "INTERNAL_ERROR", params: {} }, { status: 500 }),
      ),
    );
    await mount("/insights");
    expect(await within(performancePanel()).findByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });
});

describe("winning pattern tab", () => {
  it("asks for one App when the App filter is all", async () => {
    await mount("/insights?tab=pattern");
    expect(within(patternPanel()).getByText("Chọn một App để xem Winning Pattern")).toBeInTheDocument();
    expect(within(patternPanel()).getByRole("combobox", { name: "App" })).toBeInTheDocument();
  });

  it("shows the typical values, Hook Timing and the Top Creatives of the App", async () => {
    await mount(`/insights?tab=pattern&app=${READY_APP}`);
    const panel = patternPanel();
    expect(await within(panel).findByText("Top 4 / 16 Creative theo ROAS")).toBeInTheDocument();
    const table = within(panel).getByRole("table", { name: "Giá trị điển hình của từng Attribute ở Top Creative" });
    expect(bodyRows(table)).toHaveLength(11);
    expect(within(panel).getByText(/^Top: 1.3s/)).toBeInTheDocument();
    const tiles = within(within(panel).getByRole("list", { name: "Top Creative theo ROAS" })).getAllByRole("link");
    expect(tiles).toHaveLength(4);
  });

  it("explains a thin App and offers ranking by Spend", async () => {
    await mount(`/insights?tab=pattern&app=${SMALL_APP}`);
    const panel = patternPanel();
    expect(await within(panel).findByText("Chưa đủ Creative để so sánh")).toBeInTheDocument();
    expect(within(panel).getByText(/cần ít nhất 8/)).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Xếp theo Spend" }));
    expect(within(panel).getByRole("button", { name: "Spend" })).toHaveAttribute("aria-pressed", "true");
  });
});

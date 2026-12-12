import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mountApp, setupMockServer } from "../testing/mountApp";

const server = setupMockServer();

const table = async (): Promise<HTMLElement> => {
  const element = await screen.findByRole("table", { name: "Danh sách Campaign" });
  await waitFor(() => {
    expect(within(element).queryAllByTestId("skeleton-row")).toHaveLength(0);
  });
  return element;
};

const dataRows = (element: HTMLElement): HTMLElement[] => within(element).getAllByRole("row").slice(1);

describe("CampaignsPage", () => {
  it("lists campaigns with Spend, CPI, ROAS D7, Score, five Gates and Label", async () => {
    await mountApp("/campaigns");
    const element = await table();
    const first = dataRows(element)[0] as HTMLElement;
    expect(first).toHaveTextContent("BJ_AND_US_ROAS_Fail-Hook_v2_2026-11-04");
    expect(first).toHaveTextContent("$41,821");
    expect(first).toHaveTextContent("$1.44");
    expect(first).toHaveTextContent("83.1%");
    expect(first).toHaveTextContent("91");
    expect(first).toHaveTextContent("winner");
    expect(within(first).getAllByRole("img", { name: /: đạt$/ })).toHaveLength(5);
  });

  it("shows a dash for Pending CPI and ROAS and keeps a confirmed zero as a number", async () => {
    await mountApp("/campaigns?app=7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b13");
    const element = await table();
    const pending = dataRows(element).find((row) => row.textContent.includes("FP_AND_BR_MAI_Before-After_v2"));
    expect(pending).toBeDefined();
    expect(within(pending as HTMLElement).getAllByText("—").length).toBeGreaterThanOrEqual(2);
    const zero = dataRows(element).find((row) => row.textContent.includes("FP_IOS_US_ROAS_Challenge_v1"));
    expect(zero).toHaveTextContent("0.0%");
  });

  it("shows N/A rather than Pending for a CPI whose denominator is zero", async () => {
    server.use(
      http.get("*/api/v1/campaigns", () =>
        HttpResponse.json({
          items: [
            {
              id: "5e9d0c00-0000-4000-8000-000000000001",
              name: "ZERO_INSTALLS_ROW",
              platform: "meta",
              os: "android",
              app_id: null,
              app_name: null,
              spend: "10.0000",
              cpi: { pending: false, value: null },
              roas_d7: { pending: true, value: null },
              score: null,
              gates: [],
              label: "learning",
              platform_only: false,
            },
          ],
          next_cursor: null,
        }),
      ),
    );
    await mountApp("/campaigns");
    expect(await screen.findByText("ZERO_INSTALLS_ROW")).toBeInTheDocument();
    const cell = screen.getByText("N/A");
    expect(cell).not.toHaveTextContent("—");
    expect(cell).not.toHaveTextContent("Pending");
  });

  it("filters by Label tab through the API", async () => {
    const user = userEvent.setup();
    await mountApp("/campaigns");
    await table();
    await user.click(screen.getByRole("tab", { name: "fatigued" }));
    await waitFor(() => {
      const rows = screen.getAllByRole("row").slice(1);
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row).toHaveTextContent("fatigued");
    });
  });

  it("asks the API for the clicked sort column and flips the order on the second click", async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    server.use(
      http.get("*/api/v1/campaigns", ({ request }) => {
        const url = new URL(request.url);
        seen.push(`${url.searchParams.get("sort") ?? ""}:${url.searchParams.get("order") ?? ""}`);
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );
    await mountApp("/campaigns");
    await waitFor(() => {
      expect(seen).toContain("spend:desc");
    });
    await user.click(screen.getByRole("button", { name: "Sắp xếp CPI" }));
    await waitFor(() => {
      expect(seen).toContain("cpi:asc");
    });
    await user.click(screen.getByRole("button", { name: "Sắp xếp CPI" }));
    await waitFor(() => {
      expect(seen).toContain("cpi:desc");
    });
  });

  it("sends the debounced search text as q", async () => {
    const user = userEvent.setup();
    const queries: string[] = [];
    server.use(
      http.get("*/api/v1/campaigns", ({ request }) => {
        queries.push(new URL(request.url).searchParams.get("q") ?? "");
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );
    await mountApp("/campaigns");
    await user.type(screen.getByRole("searchbox", { name: "Tìm campaign" }), "ASMR");
    await waitFor(() => {
      expect(queries).toContain("ASMR");
    });
  });

  it("pages forward and back with the API cursor", async () => {
    const user = userEvent.setup();
    const cursors: (string | null)[] = [];
    const page = (name: string, cursor: string | null) =>
      HttpResponse.json({
        items: [
          {
            id: "5e9d0c00-0000-4000-8000-000000000001",
            name,
            platform: "meta",
            os: "android",
            app_id: null,
            app_name: null,
            spend: "10.0000",
            cpi: { pending: true, value: null },
            roas_d7: { pending: true, value: null },
            score: null,
            gates: [],
            label: "learning",
            platform_only: false,
          },
        ],
        next_cursor: cursor,
      });
    server.use(
      http.get("*/api/v1/campaigns", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        cursors.push(cursor);
        return cursor === null ? page("PAGE_ONE_ROW", "c2") : page("PAGE_TWO_ROW", null);
      }),
    );
    await mountApp("/campaigns");
    expect(await screen.findByText("PAGE_ONE_ROW")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Trước" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Sau" }));
    expect(await screen.findByText("PAGE_TWO_ROW")).toBeInTheDocument();
    expect(cursors).toContain("c2");
    expect(screen.getByRole("button", { name: "Sau" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Trước" }));
    expect(await screen.findByText("PAGE_ONE_ROW")).toBeInTheDocument();
  });

  it("navigates to the campaign detail when a row is clicked", async () => {
    const user = userEvent.setup();
    const router = await mountApp("/campaigns");
    const element = await table();
    await user.click(within(dataRows(element)[0] as HTMLElement).getAllByRole("cell")[1] as HTMLElement);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/campaigns/5e9d0c00-0000-4000-8000-000000000001");
    });
  });

  it("keeps the global filters in the URL when opening a campaign", async () => {
    const user = userEvent.setup();
    const router = await mountApp("/campaigns?os=ios");
    await table();
    await user.click(screen.getAllByRole("link", { name: /^Mở / })[0] as HTMLElement);
    await waitFor(() => {
      expect(router.state.location.pathname).toMatch(/^\/campaigns\/5e9d0c00/);
    });
    expect(router.state.location.search).toMatchObject({ os: "ios" });
  });

  it("shows the empty state when nothing matches", async () => {
    server.use(http.get("*/api/v1/campaigns", () => HttpResponse.json({ items: [], next_cursor: null })));
    await mountApp("/campaigns");
    expect(await screen.findByText("Không có Campaign")).toBeInTheDocument();
  });

  it("shows an error with retry and recovers", async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(
      http.get("*/api/v1/campaigns", () =>
        fail
          ? HttpResponse.json({ code: "ANALYTICS_UNAVAILABLE", params: {} }, { status: 503 })
          : HttpResponse.json({ items: [], next_cursor: null }),
      ),
    );
    await mountApp("/campaigns");
    const retry = await screen.findByRole("button", { name: "Thử lại" }, { timeout: 4000 });
    fail = false;
    await user.click(retry);
    expect(await screen.findByText("Không có Campaign")).toBeInTheDocument();
  });
});

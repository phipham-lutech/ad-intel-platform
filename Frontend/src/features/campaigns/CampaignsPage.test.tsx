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
    expect(first).toHaveTextContent("Winner");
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

  it("has no Label tabs and puts every filter in one toolbar above the table", async () => {
    await mountApp("/campaigns");
    await table();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    const toolbar = screen.getByRole("search", { name: "Bộ lọc Campaign" });
    for (const name of ["Tìm campaign", "Label", "App", "OS", "Ad Platform"]) {
      expect(within(toolbar).getByRole(name === "Tìm campaign" ? "searchbox" : "combobox", { name })).toBeVisible();
    }
    expect(within(toolbar).getByRole("button", { name: /^Khoảng ngày/ })).toBeVisible();
    expect(within(toolbar).queryByRole("button", { name: "Xoá bộ lọc" })).not.toBeInTheDocument();
  });

  it("filters by Label through the API and clears every filter again", async () => {
    const user = userEvent.setup();
    const labels: (string | null)[] = [];
    server.use(
      http.get("*/api/v1/campaigns", ({ request }) => {
        labels.push(new URL(request.url).searchParams.get("label"));
        return undefined;
      }),
    );
    await mountApp("/campaigns");
    await table();
    await user.selectOptions(screen.getByRole("combobox", { name: "Label" }), "fatigued");
    await waitFor(() => {
      const rows = screen.getAllByRole("row").slice(1);
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row).toHaveTextContent("Fatigued");
    });
    expect(labels).toContain("fatigued");

    await user.click(screen.getByRole("button", { name: "Xoá bộ lọc" }));
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Label" })).toHaveValue("all");
      expect(screen.getAllByRole("row").slice(1).length).toBeGreaterThan(2);
    });
    expect(screen.queryByRole("button", { name: "Xoá bộ lọc" })).not.toBeInTheDocument();
  });

  it("restores the Label and the search text from the URL", async () => {
    await mountApp("/campaigns?label=winner&q=BJ_");
    await table();
    expect(screen.getByRole("combobox", { name: "Label" })).toHaveValue("winner");
    expect(screen.getByRole("searchbox", { name: "Tìm campaign" })).toHaveValue("BJ_");
    expect(screen.getByRole("button", { name: "Xoá bộ lọc" })).toBeInTheDocument();
  });

  it("shows Opportunity next to Score and a dash with a reason when there is no Evaluation", async () => {
    server.use(
      http.get("*/api/v1/campaigns", () =>
        HttpResponse.json({
          items: [
            {
              id: "5e9d0c00-0000-4000-8000-000000000001",
              name: "EVALUATED_ROW",
              platform: "meta",
              os: "android",
              app_id: null,
              app_name: null,
              spend: "10.0000",
              cpi: { pending: true, value: null },
              roas_d7: { pending: true, value: null },
              score: "82.00",
              opportunity: "64.50",
              gates: [],
              label: "candidate",
              platform_only: false,
            },
            {
              id: "5e9d0c00-0000-4000-8000-000000000002",
              name: "NOT_EVALUATED_ROW",
              platform: "meta",
              os: "android",
              app_id: null,
              app_name: null,
              spend: "10.0000",
              cpi: { pending: true, value: null },
              roas_d7: { pending: true, value: null },
              score: null,
              opportunity: null,
              gates: [],
              label: null,
              platform_only: false,
            },
          ],
          next_cursor: null,
        }),
      ),
    );
    await mountApp("/campaigns");
    const element = await table();
    const [evaluated, missing] = dataRows(element) as [HTMLElement, HTMLElement];
    expect(within(evaluated).getByRole("meter", { name: "Opportunity" })).toHaveAttribute("aria-valuenow", "64.5");
    expect(within(evaluated).getByRole("meter", { name: "Score" })).toHaveAttribute("aria-valuenow", "82");
    expect(evaluated).toHaveTextContent("Candidate");
    expect(within(missing).queryByRole("meter")).not.toBeInTheDocument();
    expect(within(missing).getAllByText("Pending").length).toBeGreaterThanOrEqual(4);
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
    await user.click(screen.getByRole("button", { name: "Sắp xếp Spend" }));
    await waitFor(() => {
      expect(seen).toContain("spend:asc");
    });
    await user.click(screen.getByRole("button", { name: "Sắp xếp CPI" }));
    await waitFor(() => {
      expect(seen).toContain("cpi:asc");
    });
    await user.click(screen.getByRole("button", { name: "Sắp xếp CPI" }));
    await waitFor(() => {
      expect(seen).toContain("cpi:desc");
    });
    await user.click(screen.getByRole("button", { name: "Sắp xếp Opportunity" }));
    await waitFor(() => {
      expect(seen).toContain("opportunity:asc");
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
    expect(screen.getByText("Trang 2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Trước" }));
    expect(await screen.findByText("PAGE_ONE_ROW")).toBeInTheDocument();
    expect(screen.getByText("Trang 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Trang đầu" })).toBeDisabled();
  });

  it("jumps back to the first page and restarts paging when the page size changes", async () => {
    const user = userEvent.setup();
    const requests: URLSearchParams[] = [];
    server.use(
      http.get("*/api/v1/campaigns", ({ request }) => {
        const params = new URL(request.url).searchParams;
        requests.push(params);
        const cursor = params.get("cursor");
        const next = cursor === null ? "c2" : cursor === "c2" ? "c3" : null;
        return HttpResponse.json({
          items: [
            {
              id: "5e9d0c00-0000-4000-8000-000000000001",
              name: `ROW_${cursor ?? "c1"}`,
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
          next_cursor: next,
        });
      }),
    );
    await mountApp("/campaigns");
    expect(await screen.findByText("ROW_c1")).toBeInTheDocument();
    expect(requests.at(-1)?.get("limit")).toBe("25");
    await user.click(screen.getByRole("button", { name: "Sau" }));
    expect(await screen.findByText("ROW_c2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sau" }));
    expect(await screen.findByText("ROW_c3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Trang đầu" }));
    expect(await screen.findByText("ROW_c1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sau" }));
    expect(await screen.findByText("ROW_c2")).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Số dòng mỗi trang" }), "50");
    expect(await screen.findByText("ROW_c1")).toBeInTheDocument();
    const last = requests.at(-1);
    expect(last?.get("limit")).toBe("50");
    expect(last?.get("cursor")).toBeNull();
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

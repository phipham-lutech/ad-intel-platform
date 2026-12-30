import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { ApiError, buildCampaignQuery, buildOverviewQuery, useApps, useCampaigns, useOverview } from "./api";
import { handlers } from "./mocks/handlers";

import type { ReactNode } from "react";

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

const wrapper = ({ children }: { children: ReactNode }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};

const NOW = new Date("2026-12-13T02:15:00Z");

describe("query builders", () => {
  it("omits default filters and always sends the resolved UTC+7 window", () => {
    expect(buildCampaignQuery({ app: "all", os: "all", platform: "all", range: "30d" }, {}, NOW)).toEqual({
      from: "2026-11-14",
      to: "2026-12-13",
    });
  });

  it("maps active filters, label, sort and cursor to the contract parameter names", () => {
    const query = buildCampaignQuery(
      { app: "3f2c8a8e", os: "ios", platform: "meta", range: "7d" },
      { label: "winner", sort: "roas_d7", order: "desc", cursor: "abc", limit: 15 },
      NOW,
    );
    expect(query).toEqual({
      from: "2026-12-07",
      to: "2026-12-13",
      app_id: "3f2c8a8e",
      os: "ios",
      platform: "meta",
      label: "winner",
      sort: "roas_d7",
      order: "desc",
      cursor: "abc",
      limit: 15,
    });
  });

  it("names the app parameter app on the overview endpoint", () => {
    expect(buildOverviewQuery({ app: "3f2c8a8e", os: "all", platform: "tiktok", range: "7d" }, NOW)).toEqual({
      from: "2026-12-07",
      to: "2026-12-13",
      app: "3f2c8a8e",
      platform: "tiktok",
    });
  });
});

describe("hooks against the mock API", () => {
  it("loads apps", async () => {
    const { result } = renderHook(() => useApps(), { wrapper });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.length).toBeGreaterThan(1);
  });

  it("loads the Apps past the first page, so every App can be picked in a filter", async () => {
    server.use(
      http.get("*/api/v1/apps", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        return HttpResponse.json({ items: [{ id: cursor ?? "p1" }], next_cursor: cursor === null ? "p2" : null });
      }),
    );
    const { result } = renderHook(() => useApps(), { wrapper });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.map((app) => app.id)).toEqual(["p1", "p2"]);
  });

  it("loads campaigns filtered by the global filters", async () => {
    const { result } = renderHook(
      () => useCampaigns({ app: "all", os: "ios", platform: "all", range: "30d" }, { limit: 100 }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.items.length).toBeGreaterThan(0);
    expect(result.current.data?.items.every((row) => row.os === "ios")).toBe(true);
  });

  it("loads the overview", async () => {
    const { result } = renderHook(() => useOverview({ app: "all", os: "all", platform: "all", range: "7d" }), {
      wrapper,
    });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.kpis.winners).toEqual(expect.any(Number));
    expect(result.current.data?.daily).toHaveLength(7);
  });

  it("surfaces the backend error code, not a message", async () => {
    const { result } = renderHook(
      () => useCampaigns({ app: "all", os: "all", platform: "all", range: "30d" }, { forceError: true }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect(result.current.error?.code).toBe("MOCK_FORCED_ERROR");
    expect(result.current.error?.status).toBe(500);
  });
});

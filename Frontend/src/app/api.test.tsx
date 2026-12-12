import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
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

describe("query builders", () => {
  it("omits default filters from the campaign query", () => {
    expect(buildCampaignQuery({ app: "all", os: "all", platform: "all", range: "30d" }, {})).toBe("");
  });

  it("serialises active filters, label, sort and cursor", () => {
    const query = buildCampaignQuery(
      { app: "com.x", os: "ios", platform: "meta", range: "7d" },
      { label: "winner", sort: "spend", dir: "desc", cursor: "abc", limit: 15 },
    );
    const params = new URLSearchParams(query);
    expect(Object.fromEntries(params)).toEqual({
      app: "com.x",
      os: "ios",
      platform: "meta",
      label: "winner",
      sort: "spend",
      dir: "desc",
      cursor: "abc",
      limit: "15",
    });
  });

  it("adds the resolved UTC+7 window to the overview query", () => {
    const query = buildOverviewQuery(
      { app: "all", os: "all", platform: "all", range: "7d" },
      new Date("2026-12-13T02:15:00Z"),
    );
    const params = new URLSearchParams(query);
    expect(params.get("from")).toBe("2026-12-06");
    expect(params.get("to")).toBe("2026-12-12");
  });
});

describe("hooks against the mock API", () => {
  it("loads apps", async () => {
    const { result } = renderHook(() => useApps(), { wrapper });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.apps.length).toBeGreaterThan(1);
  });

  it("loads campaigns filtered by the global filters", async () => {
    const { result } = renderHook(
      () => useCampaigns({ app: "all", os: "ios", platform: "all", range: "30d" }, { limit: 100 }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.rows.every((row) => row.os === "ios")).toBe(true);
  });

  it("loads the overview", async () => {
    const { result } = renderHook(() => useOverview({ app: "all", os: "all", platform: "all", range: "7d" }), {
      wrapper,
    });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.kpis).toHaveLength(6);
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
    expect((result.current.error as ApiError).code).toBe("MOCK_FORCED_ERROR");
  });
});

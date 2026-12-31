import { RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { API_BASE_PATH } from "../api/client";
import { mockViewport } from "../components/test-utils";

import { AppProviders } from "./AppProviders";
import { handlers } from "./mocks/handlers";
import { createAppRouter } from "./router";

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

const mount = async (url: string) => {
  const router = createAppRouter({ initialEntries: [url] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  await screen.findByRole("main");
  return router;
};

const searchOf = (router: Awaited<ReturnType<typeof mount>>): Record<string, unknown> => {
  const search: unknown = router.state.location.search;
  return search as Record<string, unknown>;
};

describe("app router: pages", () => {
  it("renders the Overview route with translated navigation", async () => {
    await mount("/");
    expect(await screen.findByRole("heading", { level: 1, name: "Tổng quan" })).toBeInTheDocument();
  });

  it.each([
    ["/campaigns", "Chiến dịch"],
    ["/creatives", "Creative"],
    ["/insights", "Insight"],
    ["/health", "Sức khỏe dữ liệu"],
    ["/settings", "Cài đặt"],
  ])("serves %s with a titled page", async (path, title) => {
    await mount(path);
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeInTheDocument();
  });

  it("keeps the layout when a page throws while rendering and recovers on retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    server.use(http.get(`*${API_BASE_PATH}/overview`, () => HttpResponse.json({})));
    await mount("/");
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Đã xảy ra lỗi")).toBeInTheDocument();
    expect(within(alert).getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Điều hướng chính" })).toBeInTheDocument();
    server.resetHandlers();
    await userEvent.click(within(alert).getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Tổng quan" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it("serves the component gallery at /dev/components", async () => {
    await mount("/dev/components");
    expect(await screen.findByRole("heading", { level: 1, name: "Components" })).toBeInTheDocument();
  });
});

describe("app router: shell", () => {
  it("wraps every page in the shell with navigation, filter bar and main landmark", async () => {
    await mount("/campaigns");
    expect(screen.getAllByRole("navigation", { name: "Điều hướng chính" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("group", { name: "Bộ lọc" })).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("heading", { level: 1 })).toBeInTheDocument();
  });

  it("marks the current page in the sidebar", async () => {
    await mount("/campaigns");
    const nav = screen.getAllByRole("navigation", { name: "Điều hướng chính" })[0] as HTMLElement;
    expect(within(nav).getByRole("link", { name: /Chiến dịch/ })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: /Tổng quan/ })).not.toHaveAttribute("aria-current");
  });

  it("navigates client-side without a full page load", async () => {
    const user = userEvent.setup();
    const router = await mount("/");
    const nav = screen.getAllByRole("navigation", { name: "Điều hướng chính" })[0] as HTMLElement;
    await user.click(within(nav).getByRole("link", { name: /Creative/ }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/creatives");
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Creative" })).toBeInTheDocument();
  });

  it("offers a skip link to the main region", async () => {
    await mount("/");
    expect(screen.getByRole("link", { name: "Bỏ qua điều hướng" })).toHaveAttribute("href", "#main");
  });
});

describe("app router: scroll position of the main region", () => {
  it("returns to the top on a new page but stays put when only the search changes", async () => {
    const router = await mount("/campaigns");
    const main = screen.getByRole("main");
    await screen.findByRole("heading", { level: 1, name: "Chiến dịch" });
    main.scrollTop = 400;
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Ad Platform" }), "meta");
    await waitFor(() => {
      expect(searchOf(router)).toEqual({ platform: "meta" });
    });
    expect(main.scrollTop).toBe(400);
    await userEvent.click(screen.getByRole("link", { name: /Creative/ }));
    await screen.findByRole("heading", { level: 1, name: "Creative" });
    await waitFor(() => {
      expect(main.scrollTop).toBe(0);
    });
  });
});

describe("app router: global filters in the URL", () => {
  it("initialises the filter bar from the URL", async () => {
    await mount("/campaigns?os=ios&platform=tiktok&range=7d");
    expect(screen.getByRole("combobox", { name: "OS" })).toHaveDisplayValue("iOS");
    expect(screen.getByRole("combobox", { name: "Ad Platform" })).toHaveDisplayValue("TikTok");
    expect(screen.getByRole("button", { name: /^Khoảng ngày: 7 ngày/ })).toBeInTheDocument();
  });

  it("loads app names from the API into the App filter", async () => {
    await mount("/");
    expect(await screen.findByRole("option", { name: "Block Jewel Puzzle" })).toBeInTheDocument();
  });

  it("writes a changed filter to the URL and drops values back at their default", async () => {
    const user = userEvent.setup();
    const router = await mount("/campaigns");
    expect(searchOf(router)).toEqual({});
    await user.selectOptions(screen.getByRole("combobox", { name: "Ad Platform" }), "meta");
    await waitFor(() => {
      expect(searchOf(router)).toEqual({ platform: "meta" });
    });
    await user.selectOptions(screen.getByRole("combobox", { name: "Ad Platform" }), "all");
    await waitFor(() => {
      expect(searchOf(router)).toEqual({});
    });
  });

  it("keeps the filters when switching page from the sidebar", async () => {
    const user = userEvent.setup();
    const router = await mount("/campaigns?os=ios&range=14d");
    const nav = screen.getAllByRole("navigation", { name: "Điều hướng chính" })[0] as HTMLElement;
    await user.click(within(nav).getByRole("link", { name: /Tổng quan/ }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/");
    });
    expect(searchOf(router)).toEqual({ os: "ios", range: "14d" });
    expect(screen.getByRole("combobox", { name: "OS" })).toHaveDisplayValue("iOS");
  });

  it("keeps the filters of Insights and Creative apart, and gives each its own back", async () => {
    const user = userEvent.setup();
    const router = await mount("/insights?os=ios&range=7d");
    const open = async (name: RegExp, pathname: string) => {
      const nav = screen.getAllByRole("navigation", { name: "Điều hướng chính" })[0] as HTMLElement;
      await user.click(within(nav).getByRole("link", { name }));
      await waitFor(() => {
        expect(router.state.resolvedLocation?.pathname).toBe(pathname);
      });
    };
    await screen.findByRole("heading", { level: 1, name: "Insight" });

    await open(/Creative/, "/creatives");
    expect(searchOf(router)).toEqual({});
    await screen.findByRole("heading", { level: 1, name: "Creative" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Ad Platform" }), "meta");
    await waitFor(() => {
      expect(searchOf(router)).toEqual({ platform: "meta" });
    });

    await open(/Insight/, "/insights");
    expect(searchOf(router)).toEqual({ os: "ios", range: "7d" });
    await open(/Cài đặt/, "/settings");
    await open(/Creative/, "/creatives");
    expect(searchOf(router)).toEqual({ platform: "meta" });
  });

  it("opens Creative from the menu on its own filters after a link from Insights brought others", async () => {
    const user = userEvent.setup();
    const router = await mount("/insights?os=ios");
    await screen.findByRole("heading", { level: 1, name: "Insight" });
    await act(() => router.navigate({ to: "/creatives", search: { os: "ios", platform: "meta" } }));
    await screen.findByRole("heading", { level: 1, name: "Creative" });
    expect(searchOf(router)).toEqual({ os: "ios", platform: "meta" });
    const creative = screen.getByRole("link", { name: /^Creative$/ });
    expect(creative).toHaveAttribute("aria-current", "page");
    await user.click(creative);
    await waitFor(() => {
      expect(searchOf(router)).toEqual({});
    });
  });

  it("falls back to defaults for invalid URL values instead of failing", async () => {
    await mount("/?os=windows&range=1y&platform=<script>");
    expect(screen.getByRole("combobox", { name: "OS" })).toHaveDisplayValue("Android + iOS");
    expect(screen.getByRole("button", { name: /^Khoảng ngày: 30 ngày/ })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Ad Platform" })).toHaveDisplayValue("Mọi nền tảng");
  });
});

describe("app router: default range by page", () => {
  const rangeButton = (days: number) =>
    screen.findByRole("button", { name: new RegExp(`^Khoảng ngày: ${String(days)} ngày`) });

  it.each([
    ["/", 30],
    ["/campaigns", 14],
    ["/creatives", 14],
    ["/insights", 14],
  ])("opens %s on %i days without marking a filter as set", async (path, days) => {
    const router = await mount(path);
    expect(await rangeButton(days)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Xoá bộ lọc" })).not.toBeInTheDocument();
    expect(searchOf(router)).toEqual({});
  });

  it("requests 14 days of Campaigns", async () => {
    const spans: number[] = [];
    server.events.on("request:start", ({ request }) => {
      const url = new URL(request.url);
      if (!url.pathname.endsWith("/campaigns")) return;
      const day = (key: string) => Date.parse(url.searchParams.get(key) ?? "");
      spans.push((day("to") - day("from")) / 86_400_000 + 1);
    });
    await mount("/campaigns");
    await waitFor(() => {
      expect(spans).toContain(14);
    });
    server.events.removeAllListeners();
    expect(new Set(spans)).toEqual(new Set([14]));
  });

  it("keeps a picked 30 days on the listing and on the next page", async () => {
    const user = userEvent.setup();
    const router = await mount("/campaigns");
    await user.click(await rangeButton(14));
    await user.click(screen.getByRole("button", { name: "30 ngày" }));
    await waitFor(() => {
      expect(searchOf(router)).toEqual({ range: "30d" });
    });
    await user.click(screen.getByRole("link", { name: /Creative/ }));
    await screen.findByRole("heading", { level: 1, name: "Creative" });
    expect(await rangeButton(30)).toBeInTheDocument();
  });

  it("goes back to the default of each page when no range was picked", async () => {
    const user = userEvent.setup();
    await mount("/campaigns");
    expect(await rangeButton(14)).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: /Tổng quan/ }));
    await screen.findByRole("heading", { level: 1, name: "Tổng quan" });
    expect(await rangeButton(30)).toBeInTheDocument();
  });
});

describe("app router: responsive shell", () => {
  it("collapses the sidebar at tablet width", async () => {
    const restore = mockViewport(1100);
    await mount("/");
    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-collapsed", "true");
    restore();
  });
});

describe("app router: access by permission", () => {
  const signedInWith = (...permissions: string[]) => {
    server.use(
      http.get(`*${API_BASE_PATH}/auth/me`, () =>
        HttpResponse.json({
          csrf_token: "t",
          user: {
            id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b02",
            email: "minh.tran@lutech.vn",
            display_name: "Trần Minh",
            roles: ["viewer"],
            permissions,
            role_level: "member",
            app_scope: { all: true, app_ids: [] },
            step_up_expires_at: null,
            two_factor_enabled: false,
            two_factor_required: false,
          },
        }),
      ),
    );
  };

  it("hides the pages the User may not open and explains a direct visit", async () => {
    signedInWith("campaigns.view");
    await mount("/settings/users");
    expect(await screen.findByRole("heading", { name: "Bạn không có quyền xem trang này" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Điều hướng chính" });
    expect(within(nav).getByRole("link", { name: "Chiến dịch" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Cài đặt" })).not.toBeInTheDocument();
  });

  it("lists only the open sections in Settings", async () => {
    signedInWith("users.view", "audit.view");
    await mount("/settings/users");
    expect(await screen.findByRole("link", { name: "Users" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Roles" })).not.toBeInTheDocument();
  });
});

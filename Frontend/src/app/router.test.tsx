import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { setupServer } from "msw/node";
import { I18nextProvider } from "react-i18next";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { mockViewport } from "../components/test-utils";
import { i18n } from "../i18n";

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
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>,
  );
  await screen.findByRole("main");
  return router;
};

const searchOf = (router: Awaited<ReturnType<typeof mount>>): Record<string, unknown> =>
  router.state.location.search;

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

describe("app router: global filters in the URL", () => {
  it("initialises the filter bar from the URL", async () => {
    await mount("/campaigns?os=ios&platform=tiktok&range=7d");
    expect(screen.getByRole("combobox", { name: "OS" })).toHaveDisplayValue("iOS");
    expect(screen.getByRole("combobox", { name: "Ad Platform" })).toHaveDisplayValue("TikTok");
    expect(screen.getByRole("combobox", { name: "Khoảng ngày" })).toHaveDisplayValue("7 ngày");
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

  it("falls back to defaults for invalid URL values instead of failing", async () => {
    await mount("/?os=windows&range=1y&platform=<script>");
    expect(screen.getByRole("combobox", { name: "OS" })).toHaveDisplayValue("Android + iOS");
    expect(screen.getByRole("combobox", { name: "Khoảng ngày" })).toHaveDisplayValue("30 ngày");
    expect(screen.getByRole("combobox", { name: "Ad Platform" })).toHaveDisplayValue("Mọi nền tảng");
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

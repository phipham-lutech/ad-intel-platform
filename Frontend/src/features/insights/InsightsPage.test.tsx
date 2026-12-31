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

import { LIFT_ROWS, resetInsightsMock } from "./mocks";

const server = setupServer(...handlers);
beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  server.events.removeAllListeners();
  server.resetHandlers();
  resetInsightsMock();
});
afterAll(() => {
  server.close();
});

const withTab = (url: string): string => {
  if (url.includes("tab=")) return url;
  return `${url}${url.includes("?") ? "&" : "?"}tab=lift`;
};

const mount = async (url = "/insights") => {
  const router = createAppRouter({ initialEntries: [withTab(url)] });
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
  await screen.findByRole("region", { name: "Bảng Lift" });
  return router;
};

const queuePanel = () => screen.getByRole("region", { name: "Hàng chờ duyệt" });
const liftPanel = () => screen.getByRole("region", { name: "Bảng Lift" });

const tabCount = (name: string): string | null | undefined =>
  within(screen.getByRole("tab", { name: new RegExp(`^${name}`) })).queryByText(/^\d+$/)?.textContent;

describe("insight review queue", () => {
  it("lists proposed insights first with per-status counts", async () => {
    await mount();
    const list = await within(queuePanel()).findByRole("list", { name: "Danh sách Insight Chờ duyệt" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    expect(tabCount("Chờ duyệt")).toBe("5");
    expect(tabCount("Đã duyệt")).toBe("2");
    expect(tabCount("Đã bỏ")).toBe("1");
  });

  it("falls back to a statement template when the AI text is missing", async () => {
    await mount();
    expect(
      await within(queuePanel()).findByText(/có Win Rate cao hơn \d,\d{2} lần so với nhóm còn lại/),
    ).toBeInTheDocument();
  });

  it("shows the real Lift evidence of each insight beside its statement", async () => {
    await mount();
    const list = await within(queuePanel()).findByRole("list", { name: "Danh sách Insight Chờ duyệt" });
    const bars = await within(list).findAllByRole("img", { name: /^Lift \d+\.\d{2}, khoảng từ/ });
    expect(bars).toHaveLength(5);
    expect(within(list).getAllByText(/^Win Rate .+% \(\d+ mẫu\), còn lại .+% \(\d+ mẫu\)$/)).toHaveLength(5);
  });

  it("keeps the Lift of the statement and draws no bar when the evidence cannot be loaded", async () => {
    server.use(http.get("*/api/v1/lift", () => HttpResponse.json({ code: "INTERNAL_ERROR" }, { status: 500 })));
    await mount();
    const list = await within(queuePanel()).findByRole("list", { name: "Danh sách Insight Chờ duyệt" });
    expect(within(list).getAllByText(/^\d+\.\d{2}$/)).toHaveLength(5);
    expect(within(list).queryByRole("img")).not.toBeInTheDocument();
    expect(within(list).queryByText(/^Win Rate \d/)).not.toBeInTheDocument();
  });

  it("confirms a proposed insight and moves it to the confirmed tab", async () => {
    const user = userEvent.setup();
    await mount();
    await within(queuePanel()).findByRole("list");
    await user.click(screen.getAllByRole("button", { name: /^Duyệt Insight/ })[0] as HTMLElement);
    expect(await screen.findByText("Đã duyệt Insight")).toBeInTheDocument();
    await waitFor(() => {
      expect(tabCount("Chờ duyệt")).toBe("4");
    });
    expect(tabCount("Đã duyệt")).toBe("3");
  });

  it("asks for confirmation before dismissing, and can be cancelled", async () => {
    const user = userEvent.setup();
    await mount();
    await within(queuePanel()).findByRole("list");
    await user.click(screen.getAllByRole("button", { name: /^Bỏ Insight/ })[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog", { name: "Bỏ Insight này?" });
    await user.click(within(dialog).getByRole("button", { name: "Hủy" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(tabCount("Chờ duyệt")).toBe("5");
  });

  it("retires a proposed insight after confirmation", async () => {
    const user = userEvent.setup();
    await mount();
    await within(queuePanel()).findByRole("list");
    await user.click(screen.getAllByRole("button", { name: /^Bỏ Insight/ })[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog", { name: "Bỏ Insight này?" });
    await user.click(within(dialog).getByRole("button", { name: "Bỏ Insight" }));
    expect(await screen.findByText("Đã bỏ Insight")).toBeInTheDocument();
    await waitFor(() => {
      expect(tabCount("Đã bỏ")).toBe("2");
    });
    expect(tabCount("Chờ duyệt")).toBe("4");
  });

  it("shows an error toast and keeps the insight when the review fails", async () => {
    const user = userEvent.setup();
    server.use(
      http.patch("*/api/v1/insights/:id", () => HttpResponse.json({ code: "INTERNAL_ERROR" }, { status: 500 })),
    );
    await mount();
    await within(queuePanel()).findByRole("list");
    await user.click(screen.getAllByRole("button", { name: /^Duyệt Insight/ })[0] as HTMLElement);
    expect(await screen.findByText("Không cập nhật được Insight")).toBeInTheDocument();
    expect(tabCount("Chờ duyệt")).toBe("5");
  });

  it("hides review actions without the insights.review permission", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({
          csrf_token: "t",
          user: {
            id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01",
            email: "viewer@lutech.vn",
            display_name: "Viewer",
            roles: ["viewer"],
            permissions: ["insights.view"],
            app_scope: { all: true, app_ids: [] },
            step_up_expires_at: null,
            two_factor_enabled: false,
            two_factor_required: false,
          },
        }),
      ),
    );
    await mount();
    await within(queuePanel()).findByRole("list");
    await screen.findByRole("button", { name: "Menu tài khoản" });
    expect(screen.queryByRole("button", { name: /^Duyệt Insight/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Xem bằng chứng/ }).length).toBeGreaterThan(0);
  });

  it("opens the evidence drawer with the linked Lift rows and their CI", async () => {
    const user = userEvent.setup();
    await mount();
    await within(queuePanel()).findByRole("list");
    await user.click(screen.getAllByRole("button", { name: /^Xem bằng chứng/ })[0] as HTMLElement);
    const drawer = await screen.findByRole("dialog", { name: "Chi tiết Insight" });
    const evidence = await within(drawer).findByRole("list", { name: "Bằng chứng Lift" });
    expect(within(evidence).getAllByRole("listitem")).toHaveLength(1);
    expect(
      within(evidence).getByRole("img", { name: /khoảng từ .* đến .*, khoảng tin cậy nằm trên 1\.0/ }),
    ).toBeInTheDocument();
  });

  it("shows platform-only evidence in the drawer even though /lift defaults to the mmp basis", async () => {
    const user = userEvent.setup();
    const lifts: (string | null)[] = [];
    server.events.on("request:start", ({ request }) => {
      const url = new URL(request.url);
      if (url.pathname.endsWith("/lift")) lifts.push(url.searchParams.get("basis"));
    });
    const evidenceRow = LIFT_ROWS[17];
    expect(evidenceRow?.basis).toBe("platform_only");
    await mount();
    const list = await within(queuePanel()).findByRole("list", { name: "Danh sách Insight Chờ duyệt" });
    const item = within(list)
      .getAllByRole("listitem")
      .find((li) => /Hook type = ugc có Win Rate cao hơn \d,\d{2} lần/.test(li.textContent));
    expect(item).toBeDefined();
    await user.click(within(item as HTMLElement).getByRole("button", { name: /^Xem bằng chứng/ }));
    const drawer = await screen.findByRole("dialog", { name: "Chi tiết Insight" });
    const evidence = await within(drawer).findByRole("list", { name: "Bằng chứng Lift" });
    expect(within(evidence).getAllByRole("listitem")).toHaveLength(1);
    expect(lifts).toEqual(expect.arrayContaining(["mmp", "platform_only"]));
  });

  it("treats a /lift request without basis as mmp, like the contract default", async () => {
    const response = await fetch("http://localhost/api/v1/lift");
    const body = (await response.json()) as { items: { basis: string }[] };
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items.every((row) => row.basis === "mmp")).toBe(true);
  });

  it("shows the empty state for a status without insights", async () => {
    const user = userEvent.setup();
    server.use(http.get("*/api/v1/insights", () => HttpResponse.json({ items: [], next_cursor: null })));
    await mount();
    expect(await within(queuePanel()).findByText("Không có Insight chờ duyệt")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /^Đã bỏ/ }));
    expect(await within(queuePanel()).findByText("Chưa có Insight nào bị bỏ")).toBeInTheDocument();
  });

  it("shows a retryable error state when the queue fails to load", async () => {
    const user = userEvent.setup();
    let failing = true;
    server.use(
      http.get("*/api/v1/insights", () =>
        failing
          ? HttpResponse.json({ code: "INTERNAL_ERROR" }, { status: 500 })
          : HttpResponse.json({ items: [], next_cursor: null }),
      ),
    );
    await mount();
    expect(await within(queuePanel()).findByText("Không tải được danh sách Insight")).toBeInTheDocument();
    failing = false;
    await user.click(within(queuePanel()).getByRole("button", { name: "Thử lại" }));
    expect(await within(queuePanel()).findByText("Không có Insight chờ duyệt")).toBeInTheDocument();
  });

  it("scopes the queue to the App filter in the URL", async () => {
    const router = await mount("/insights?app=7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b12");
    await within(queuePanel()).findByRole("list");
    expect(router.state.location.search).toEqual({ app: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b12", tab: "lift" });
    expect(tabCount("Chờ duyệt")).toBe("1");
  });
});

describe("lift table", () => {
  it("shows MMP rows by default with Lift and a CI column", async () => {
    await mount();
    const panel = liftPanel();
    const table = await within(panel).findByRole("table", { name: /Lift theo Creative Attribute/ });
    const mmpCount = LIFT_ROWS.filter((row) => row.basis === "mmp").length;
    expect(within(table).getAllByRole("row")).toHaveLength(Math.min(mmpCount, 20) + 1);
    expect(within(table).getByRole("columnheader", { name: /Khoảng tin cậy/ })).toBeInTheDocument();
    expect(within(table).getAllByRole("img", { name: /^Lift \d/ }).length).toBeGreaterThan(0);
    expect(within(panel).getByRole("button", { name: "MMP", pressed: true })).toBeInTheDocument();
  });

  it("switches basis to platform-only and explains it is kept separate", async () => {
    const user = userEvent.setup();
    await mount();
    const panel = liftPanel();
    await within(panel).findByRole("table");
    expect(within(panel).queryByText(/không trộn với Lift dựa trên Adjust/)).not.toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Platform-only" }));
    expect(within(panel).getByRole("button", { name: "Platform-only", pressed: true })).toBeInTheDocument();
    expect(within(panel).getByText(/không trộn với Lift dựa trên Adjust/)).toBeInTheDocument();
    await waitFor(() => {
      const rows = within(panel).getAllByRole("row");
      expect(rows).toHaveLength(LIFT_ROWS.filter((row) => row.basis === "platform_only").length + 1);
    });
  });

  it("sorts by Lift descending by default and toggles direction", async () => {
    const user = userEvent.setup();
    await mount();
    const panel = liftPanel();
    const table = await within(panel).findByRole("table");
    const liftOf = (rowIndex: number): number => {
      const cells = within(within(table).getAllByRole("row")[rowIndex] as HTMLElement).getAllByRole("cell");
      return Number(cells[1]?.textContent);
    };
    expect(liftOf(1)).toBeGreaterThanOrEqual(liftOf(2));
    await user.click(within(table).getByRole("button", { name: "Sắp xếp Lift" }));
    expect(liftOf(1)).toBeLessThanOrEqual(liftOf(2));
  });

  it("filters by attribute", async () => {
    const user = userEvent.setup();
    await mount();
    const panel = liftPanel();
    await within(panel).findByRole("table");
    await user.selectOptions(within(panel).getByRole("combobox", { name: "Thuộc tính" }), "cta");
    await waitFor(() => {
      expect(within(panel).getAllByRole("row")).toHaveLength(
        LIFT_ROWS.filter((r) => r.basis === "mmp" && r.attribute === "cta").length + 1,
      );
    });
  });

  it("paginates when rows exceed one page", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 25 }, (_, index) => ({
      ...(LIFT_ROWS[0] as (typeof LIFT_ROWS)[number]),
      id: `bulk-${String(index)}`,
      value: `v${String(index)}`,
    }));
    server.use(http.get("*/api/v1/lift", () => HttpResponse.json({ items: many })));
    await mount();
    const panel = liftPanel();
    await within(panel).findByRole("table");
    expect(within(panel).getByText("1–20 / 25")).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Sau" }));
    expect(within(panel).getByText("21–25 / 25")).toBeInTheDocument();
  });

  it("shows the empty and error states", async () => {
    server.use(http.get("*/api/v1/lift", () => HttpResponse.json({ items: [] })));
    await mount();
    expect(await within(liftPanel()).findByText("Chưa có Lift cho bộ lọc này")).toBeInTheDocument();
  });

  it("shows an error state when Lift fails to load", async () => {
    server.use(http.get("*/api/v1/lift", () => HttpResponse.json({ code: "INTERNAL_ERROR" }, { status: 500 })));
    await mount();
    expect(await within(liftPanel()).findByRole("alert")).toBeInTheDocument();
  });

  it("applies the OS and Ad Platform filters to the request", async () => {
    await mount("/insights?os=ios&platform=tiktok");
    const panel = liftPanel();
    await within(panel).findByRole("table");
    await waitFor(() => {
      const rows = within(panel).getAllByRole("row");
      expect(rows).toHaveLength(
        LIFT_ROWS.filter((r) => r.basis === "mmp" && r.os === "ios" && r.platform === "tiktok").length + 1,
      );
    });
  });
});

import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, LayoutDashboard, Settings } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "./AppShell";
import { mockViewport, renderWithI18n } from "./test-utils";

import type { NavGroup } from "./AppShell";

const groups: NavGroup[] = [
  {
    key: "analyze",
    label: "Phân tích",
    items: [
      { key: "overview", label: "Tổng quan", to: "/", icon: LayoutDashboard, tone: "violet" },
      { key: "health", label: "Sức khỏe dữ liệu", to: "/health", icon: Activity, tone: "emerald", badge: 6 },
    ],
  },
  {
    key: "system",
    label: "Hệ thống",
    items: [{ key: "settings", label: "Cài đặt", to: "/settings", icon: Settings, tone: "slate" }],
  },
];

const renderShell = (props: Partial<React.ComponentProps<typeof AppShell>> = {}) =>
  renderWithI18n(
    <AppShell
      navGroups={groups}
      activeKey="overview"
      filters={<div data-testid="filters">filters</div>}
      headerRight={<span data-testid="header-right">right</span>}
      account={<span data-testid="account">account</span>}
      {...props}
    >
      <h1>Trang</h1>
    </AppShell>,
  );

let restoreViewport: (() => void) | undefined;
afterEach(() => {
  restoreViewport?.();
  restoreViewport = undefined;
});

describe("AppShell landmarks", () => {
  it("renders navigation, banner and main landmarks around the page", () => {
    renderShell();
    expect(screen.getAllByRole("navigation", { name: "Điều hướng chính" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("banner")).toContainElement(screen.getByTestId("filters"));
    expect(screen.getByRole("banner")).toContainElement(screen.getByTestId("header-right"));
    expect(screen.getByRole("banner")).toContainElement(screen.getByTestId("account"));
    expect(screen.getByRole("main")).toContainElement(screen.getByRole("heading", { name: "Trang" }));
  });

  it("offers a skip link that targets the main region", async () => {
    const user = userEvent.setup();
    renderShell();
    await user.tab();
    const skip = screen.getByRole("link", { name: "Bỏ qua điều hướng" });
    expect(skip).toHaveFocus();
    expect(skip).toHaveAttribute("href", "#main");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
  });
});

describe("AppShell navigation", () => {
  const sidebar = (): HTMLElement => screen.getAllByRole("navigation", { name: "Điều hướng chính" })[0] as HTMLElement;

  it("marks the active item with aria-current and links every item", () => {
    renderShell();
    const links = within(sidebar()).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/", "/health", "/settings"]);
    expect(within(sidebar()).getByRole("link", { name: /Tổng quan/ })).toHaveAttribute("aria-current", "page");
    expect(within(sidebar()).getByRole("link", { name: /Sức khỏe dữ liệu/ })).not.toHaveAttribute("aria-current");
  });

  it("shows a count badge with a spoken label", () => {
    renderShell();
    const link = within(sidebar()).getByRole("link", { name: /Sức khỏe dữ liệu/ });
    expect(within(link).getByText("6")).toBeInTheDocument();
    expect(link).toHaveAccessibleName("Sức khỏe dữ liệu, 6 mục cần xử lý");
  });

  it("labels each navigation group and shows the product brand", () => {
    renderShell();
    expect(within(sidebar()).getByRole("group", { name: "Phân tích" })).toBeInTheDocument();
    const system = within(sidebar()).getByRole("group", { name: "Hệ thống" });
    expect(within(system).getByRole("link", { name: "Cài đặt" })).toHaveAttribute("href", "/settings");
    expect(screen.getAllByText("Ads Analytics").length).toBeGreaterThan(0);
  });

  it("uses a custom link renderer so the router can own navigation", () => {
    renderShell({
      renderLink: ({ item, className, children, current }) => (
        <button type="button" data-testid={`link-${item.key}`} className={className} aria-current={current}>
          {children}
        </button>
      ),
    });
    expect(screen.getAllByTestId("link-overview").length).toBeGreaterThan(0);
  });
});

describe("AppShell collapse", () => {
  const aside = (): HTMLElement => screen.getByTestId("sidebar");

  it("starts expanded on a wide viewport", () => {
    restoreViewport = mockViewport(1440);
    renderShell();
    expect(aside()).toHaveAttribute("data-collapsed", "false");
    expect(screen.getByRole("button", { name: "Thu gọn menu" })).toHaveAttribute("aria-expanded", "true");
  });

  it("collapses to icons manually and keeps accessible names", async () => {
    restoreViewport = mockViewport(1440);
    const user = userEvent.setup();
    renderShell();
    await user.click(screen.getByRole("button", { name: "Thu gọn menu" }));
    expect(aside()).toHaveAttribute("data-collapsed", "true");
    expect(screen.getByRole("button", { name: "Mở rộng menu" })).toHaveAttribute("aria-expanded", "false");
    expect(within(aside()).getByRole("link", { name: /Tổng quan/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mở rộng menu" }));
    expect(aside()).toHaveAttribute("data-collapsed", "false");
  });

  it("collapses automatically between 1024 and 1279 px and hides the manual toggle", () => {
    restoreViewport = mockViewport(1100);
    renderShell();
    expect(aside()).toHaveAttribute("data-collapsed", "true");
    expect(screen.queryByRole("button", { name: "Mở rộng menu" })).not.toBeInTheDocument();
  });

  it("shows the label as a tooltip when collapsed", async () => {
    restoreViewport = mockViewport(1100);
    const user = userEvent.setup();
    renderShell();
    await user.hover(within(aside()).getByRole("link", { name: /Sức khỏe dữ liệu/ }));
    expect((await screen.findByRole("tooltip")).textContent).toBe("Sức khỏe dữ liệu");
  });
});

describe("AppShell mobile menu", () => {
  it("opens the navigation in a drawer from the menu button and closes it on selection", async () => {
    restoreViewport = mockViewport(800);
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    renderShell({ onNavigate });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mở menu" }));
    const drawer = await screen.findByRole("dialog", { name: "Menu" });
    await user.click(within(drawer).getByRole("link", { name: /Sức khỏe dữ liệu/ }));
    expect(onNavigate).toHaveBeenCalledWith("health");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

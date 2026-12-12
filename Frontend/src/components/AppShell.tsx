import { Menu, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { BrandMark } from "./BrandMark";
import { Button } from "./Button";
import { cn } from "./cn";
import { Drawer } from "./Drawer";
import { Tooltip } from "./Tooltip";
import { useMediaQuery } from "./useMediaQuery";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export interface NavItem {
  key: string;
  label: string;
  to: string;
  icon: LucideIcon;
  badge?: number | undefined;
}

export interface ShellUser {
  name: string;
  role: string;
}

export interface NavLinkRenderProps {
  item: NavItem;
  className: string;
  current: "page" | undefined;
  ariaLabel: string;
  onClick: () => void;
  children: ReactNode;
}

export type NavLinkRenderer = (props: NavLinkRenderProps) => ReactNode;

interface AppShellProps {
  navItems: readonly NavItem[];
  footerItems?: readonly NavItem[] | undefined;
  activeKey: string;
  user?: ShellUser | undefined;
  filters: ReactNode;
  headerRight?: ReactNode | undefined;
  renderLink?: NavLinkRenderer | undefined;
  onNavigate?: ((key: string) => void) | undefined;
  children: ReactNode;
}

const AUTO_COLLAPSE_QUERY = "(min-width: 1024px) and (max-width: 1279.98px)";

const defaultRenderLink: NavLinkRenderer = ({ item, className, current, ariaLabel, onClick, children }) => (
  <a href={item.to} className={className} aria-current={current} aria-label={ariaLabel} onClick={onClick}>
    {children}
  </a>
);

const initialsOf = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.charAt(0) ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? "") : "";
  return `${first}${last}`.toUpperCase();
};

interface NavListProps {
  label: string;
  items: readonly NavItem[];
  activeKey: string;
  collapsed: boolean;
  renderLink: NavLinkRenderer;
  onNavigate: (key: string) => void;
}

function NavList({ label, items, activeKey, collapsed, renderLink, onNavigate }: NavListProps) {
  const { t } = useTranslation("components");
  return (
    <nav aria-label={label} className="flex flex-col gap-0.5">
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.key === activeKey;
        const hasBadge = item.badge !== undefined && item.badge > 0;
        const ariaLabel = hasBadge ? `${item.label}, ${t("shell.badge", { count: item.badge })}` : item.label;
        const link = renderLink({
          item,
          ariaLabel,
          current: active ? "page" : undefined,
          onClick: () => {
            onNavigate(item.key);
          },
          className: cn(
            "relative flex h-9 items-center gap-2.5 rounded-control px-2.5 text-body font-medium",
            collapsed && "justify-center px-0",
            active
              ? "bg-primary-soft text-primary-soft-fg before:absolute before:inset-y-2 before:-left-3 before:w-[3px] before:rounded-r-[3px] before:bg-primary"
              : "text-foreground-muted hover:bg-surface-muted hover:text-foreground",
          ),
          children: (
            <>
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              <span className={cn("truncate", collapsed && "sr-only")}>{item.label}</span>
              {hasBadge ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "num inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-warning-soft px-1.5 text-caption font-semibold text-warning",
                    collapsed ? "absolute top-0.5 right-1 h-4 min-w-4 px-1" : "ml-auto",
                  )}
                >
                  {item.badge}
                </span>
              ) : null}
            </>
          ),
        });
        return collapsed ? (
          <Tooltip key={item.key} content={item.label} side="right">
            <span className="block">{link}</span>
          </Tooltip>
        ) : (
          <span key={item.key} className="block">
            {link}
          </span>
        );
      })}
    </nav>
  );
}

interface SidebarBodyProps extends Omit<NavListProps, "label" | "items"> {
  navItems: readonly NavItem[];
  footerItems: readonly NavItem[];
  user: ShellUser | undefined;
  toggle?: ReactNode;
}

function SidebarBody({ navItems, footerItems, user, toggle, collapsed, ...list }: SidebarBodyProps) {
  const { t } = useTranslation("components");
  return (
    <div className="flex h-full flex-col px-3 py-4">
      <div className={cn("flex items-center gap-2.5 px-2 pb-5", collapsed && "justify-center px-0")}>
        <BrandMark />
        <span className={cn("text-section", collapsed && "sr-only")}>{t("shell.brand")}</span>
      </div>
      <NavList label={t("shell.navLabel")} items={navItems} collapsed={collapsed} {...list} />
      {footerItems.length > 0 ? (
        <>
          <div role="separator" className="mx-1 my-3 h-px bg-border" />
          <NavList label={t("shell.footerNavLabel")} items={footerItems} collapsed={collapsed} {...list} />
        </>
      ) : null}
      <div className="mt-auto flex flex-col gap-2 pt-3">
        {toggle}
        {user ? (
          <div
            className={cn(
              "flex items-center gap-2.5 border-t border-border px-2 pt-3",
              collapsed && "justify-center px-0",
            )}
          >
            <span
              title={user.name}
              className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-label font-semibold text-primary-soft-fg"
            >
              {initialsOf(user.name)}
            </span>
            <div className={cn("min-w-0", collapsed && "sr-only")}>
              <p className="truncate text-body">{user.name}</p>
              <p className="truncate text-label font-normal text-foreground-muted">{user.role}</p>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function AppShell({
  navItems,
  footerItems = [],
  activeKey,
  user,
  filters,
  headerRight,
  renderLink = defaultRenderLink,
  onNavigate,
  children,
}: AppShellProps) {
  const { t } = useTranslation("components");
  const autoCollapsed = useMediaQuery(AUTO_COLLAPSE_QUERY);
  const [manualCollapsed, setManualCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const collapsed = autoCollapsed || manualCollapsed;

  const notify = (key: string): void => {
    onNavigate?.(key);
  };

  const toggle = autoCollapsed ? null : (
    <Button
      variant="ghost"
      iconOnly
      aria-expanded={!manualCollapsed}
      aria-label={manualCollapsed ? t("shell.expand") : t("shell.collapse")}
      onClick={() => {
        setManualCollapsed((value) => !value);
      }}
      className={cn("self-start", !manualCollapsed && "ml-1")}
    >
      {manualCollapsed ? (
        <PanelLeftOpen aria-hidden="true" className="size-4" />
      ) : (
        <PanelLeftClose aria-hidden="true" className="size-4" />
      )}
    </Button>
  );

  return (
    <div className="flex min-h-screen bg-background">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-control focus:bg-surface focus:px-3 focus:py-2 focus:text-table focus:font-medium focus:shadow-menu"
      >
        {t("shell.skip")}
      </a>
      <aside
        data-testid="sidebar"
        data-collapsed={collapsed}
        className={cn(
          "sticky top-0 h-screen shrink-0 border-r border-border bg-surface max-lg:hidden motion-safe:transition-[width] motion-safe:duration-150",
          collapsed ? "w-[var(--sidebar-width-collapsed)]" : "w-[var(--sidebar-width)]",
        )}
      >
        <SidebarBody
          navItems={navItems}
          footerItems={footerItems}
          user={user}
          toggle={toggle}
          collapsed={collapsed}
          activeKey={activeKey}
          renderLink={renderLink}
          onNavigate={notify}
        />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex min-h-[var(--header-height)] flex-wrap items-center gap-x-2 gap-y-2 border-b border-border bg-surface px-3 max-lg:py-2 lg:px-4 xl:px-6">
          <Button
            variant="ghost"
            iconOnly
            aria-label={t("shell.openMenu")}
            onClick={() => {
              setMenuOpen(true);
            }}
            className="lg:hidden"
          >
            <Menu aria-hidden="true" className="size-4" />
          </Button>
          <span className="text-section lg:hidden">{t("shell.brand")}</span>
          <div className="min-w-0 max-lg:order-last max-lg:w-full">{filters}</div>
          <div className="ml-auto flex items-center gap-2">{headerRight}</div>
        </header>
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto flex w-full max-w-[1920px] min-w-0 flex-1 flex-col gap-4 p-4 outline-none xl:p-6"
        >
          {children}
        </main>
      </div>
      <Drawer
        open={menuOpen}
        onOpenChange={setMenuOpen}
        title={t("shell.menuTitle")}
        side="left"
        className="w-[var(--sidebar-width)] lg:hidden"
        flush
      >
        <SidebarBody
          navItems={navItems}
          footerItems={footerItems}
          user={user}
          collapsed={false}
          activeKey={activeKey}
          renderLink={renderLink}
          onNavigate={(key) => {
            notify(key);
            setMenuOpen(false);
          }}
        />
      </Drawer>
    </div>
  );
}

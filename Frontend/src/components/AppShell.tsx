import { Menu, PanelLeft } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { ActiveNavProvider, MENU_TONE_CLASS } from "./activeNav";
import { Brand } from "./Brand";
import { Button } from "./Button";
import { cn } from "./cn";
import { Drawer } from "./Drawer";
import { Tooltip } from "./Tooltip";
import { useMediaQuery } from "./useMediaQuery";

import type { ActiveNav, MenuTone } from "./activeNav";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export type { MenuTone } from "./activeNav";

export interface NavItem {
  key: string;
  label: string;
  to: string;
  icon: LucideIcon;
  tone?: MenuTone | undefined;
  badge?: number | undefined;
}

export interface NavGroup {
  key: string;
  label: string;
  items: readonly NavItem[];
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
  navGroups: readonly NavGroup[];
  activeKey: string;
  filters: ReactNode;
  headerRight?: ReactNode | undefined;
  account?: ReactNode | undefined;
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

interface NavLinkProps {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  renderLink: NavLinkRenderer;
  onNavigate: (key: string) => void;
}

function NavLink({ item, active, collapsed, renderLink, onNavigate }: NavLinkProps) {
  const { t } = useTranslation("components");
  const Icon = item.icon;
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
      "relative flex h-9 items-center gap-2.5 rounded-control px-2.5 text-body",
      collapsed && "justify-center px-0",
      active
        ? "bg-primary-soft font-medium text-primary-soft-fg"
        : "text-foreground hover:bg-surface-muted hover:text-foreground",
    ),
    children: (
      <>
        <Icon aria-hidden="true" className={cn("size-4 shrink-0", MENU_TONE_CLASS[item.tone ?? "slate"])} />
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
    <Tooltip content={item.label} side="right">
      <span className="block">{link}</span>
    </Tooltip>
  ) : (
    <span className="block">{link}</span>
  );
}

function NavSection({
  group,
  collapsed,
  ...link
}: Omit<NavLinkProps, "item" | "active"> & { group: NavGroup } & {
  activeKey: string;
}) {
  const labelId = useId();
  const { activeKey, ...rest } = link;
  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-0.5">
      <span id={labelId} className={cn("px-2.5 pb-1 text-label text-foreground-muted", collapsed && "sr-only")}>
        {group.label}
      </span>
      {group.items.map((item) => (
        <NavLink key={item.key} item={item} active={item.key === activeKey} collapsed={collapsed} {...rest} />
      ))}
    </div>
  );
}

interface SidebarBodyProps {
  navGroups: readonly NavGroup[];
  activeKey: string;
  collapsed: boolean;
  renderLink: NavLinkRenderer;
  onNavigate: (key: string) => void;
}

function SidebarBody({ navGroups, collapsed, ...link }: SidebarBodyProps) {
  const { t } = useTranslation("components");
  return (
    <div className="flex h-full flex-col overflow-y-auto px-2 py-3">
      <div className={cn("px-2 pb-5", collapsed && "flex justify-center px-0")}>
        <Brand markOnly={collapsed} />
      </div>
      <nav aria-label={t("shell.navLabel")} className={cn("flex flex-col", collapsed ? "gap-3" : "gap-5")}>
        {navGroups.map((group) => (
          <NavSection key={group.key} group={group} collapsed={collapsed} {...link} />
        ))}
      </nav>
    </div>
  );
}

const findActive = (groups: readonly NavGroup[], activeKey: string): ActiveNav | undefined => {
  for (const group of groups) {
    const item = group.items.find((candidate) => candidate.key === activeKey);
    if (item) return { label: item.label, icon: item.icon, tone: item.tone ?? "slate", groupLabel: group.label };
  }
  return undefined;
};

export function AppShell({
  navGroups,
  activeKey,
  filters,
  headerRight,
  account,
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

  return (
    <ActiveNavProvider value={findActive(navGroups, activeKey)}>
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
            "sticky top-0 h-screen shrink-0 p-2 pr-0 max-lg:hidden motion-safe:transition-[width] motion-safe:duration-150",
            collapsed ? "w-[var(--sidebar-width-collapsed)]" : "w-[var(--sidebar-width)]",
          )}
        >
          <div className="h-full rounded-panel border border-border bg-surface shadow-sm">
            <SidebarBody
              navGroups={navGroups}
              collapsed={collapsed}
              activeKey={activeKey}
              renderLink={renderLink}
              onNavigate={notify}
            />
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-10 flex min-h-[var(--header-height)] flex-wrap items-center gap-x-2 gap-y-2 border-b border-border/60 bg-background/80 px-3 backdrop-blur max-lg:py-2 lg:px-4 xl:px-6">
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
            {autoCollapsed ? null : (
              <Button
                variant="ghost"
                iconOnly
                aria-expanded={!manualCollapsed}
                aria-label={manualCollapsed ? t("shell.expand") : t("shell.collapse")}
                onClick={() => {
                  setManualCollapsed((value) => !value);
                }}
                className="max-lg:hidden"
              >
                <PanelLeft aria-hidden="true" className="size-4" />
              </Button>
            )}
            <Brand className="lg:hidden" markOnly />
            <div className="min-w-0 max-lg:order-last max-lg:w-full">{filters}</div>
            <div className="ml-auto flex items-center gap-2">
              {headerRight}
              {account}
            </div>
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
            navGroups={navGroups}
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
    </ActiveNavProvider>
  );
}

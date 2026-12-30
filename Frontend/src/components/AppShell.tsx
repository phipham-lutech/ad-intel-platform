import { Menu, PanelLeft, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "./Brand";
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
  footer?: ((collapsed: boolean) => ReactNode) | undefined;
  renderLink?: NavLinkRenderer | undefined;
  onNavigate?: ((key: string) => void) | undefined;
  children: ReactNode;
}

const AUTO_COLLAPSE_QUERY = "(min-width: 1024px) and (max-width: 1279.98px)";
const MOBILE_QUERY = "(max-width: 1023.98px)";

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
      "relative flex h-[42px] items-center gap-3 rounded-control px-3 text-body",
      collapsed && "h-[46px] justify-center px-0",
      active ? "bg-primary font-semibold text-white" : "font-medium text-foreground-nav hover:bg-background-hover",
    ),
    children: (
      <>
        <Icon aria-hidden="true" className="size-[18px] shrink-0" />
        <span className={cn("truncate", collapsed && "sr-only")}>{item.label}</span>
        {hasBadge ? (
          <span
            aria-hidden="true"
            className={cn(
              "num inline-flex h-5 min-w-5 items-center justify-center rounded-badge bg-coral px-1.5 text-label font-bold text-foreground",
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
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-1">
      <span
        id={labelId}
        className={cn("px-3 pb-1 text-label font-semibold text-foreground-muted", collapsed && "sr-only")}
      >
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
  toggle?: ReactNode | undefined;
  footer?: ReactNode | undefined;
}

function SidebarBody({ navGroups, collapsed, toggle, footer, ...link }: SidebarBodyProps) {
  const { t } = useTranslation("components");
  return (
    <div className={cn("flex h-full flex-col gap-5 pt-5 pb-4", collapsed ? "px-3.5" : "pr-4 pl-3.5")}>
      <div className={cn("flex items-center gap-2", collapsed ? "flex-col" : "pl-2")}>
        <Brand markOnly={collapsed} />
        {toggle}
      </div>
      <nav
        aria-label={t("shell.navLabel")}
        className={cn("-mx-1 flex min-h-0 flex-1 flex-col overflow-y-auto px-1 py-1", collapsed ? "gap-3" : "gap-5")}
      >
        {navGroups.map((group) => (
          <NavSection key={group.key} group={group} collapsed={collapsed} {...link} />
        ))}
      </nav>
      {footer ? <div className="flex shrink-0 flex-col gap-2">{footer}</div> : null}
    </div>
  );
}

export function AppShell({
  navGroups,
  activeKey,
  footer,
  renderLink = defaultRenderLink,
  onNavigate,
  children,
}: AppShellProps) {
  const { t } = useTranslation("components");
  const autoCollapsed = useMediaQuery(AUTO_COLLAPSE_QUERY);
  const mobile = useMediaQuery(MOBILE_QUERY);
  const [manualCollapsed, setManualCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const collapsed = autoCollapsed || manualCollapsed;

  const notify = (key: string): void => {
    onNavigate?.(key);
  };

  return (
    <div className="flex h-dvh overflow-hidden bg-background max-lg:flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-control focus:bg-surface focus:px-3 focus:py-2 focus:text-table focus:font-medium focus:shadow-menu"
      >
        {t("shell.skip")}
      </a>
      {mobile ? (
        <header className="flex h-14 shrink-0 items-center gap-2 px-3">
          <Button
            variant="ghost"
            iconOnly
            aria-label={t("shell.openMenu")}
            onClick={() => {
              setMenuOpen(true);
            }}
            className="text-foreground-nav hover:bg-background-hover"
          >
            <Menu aria-hidden="true" className="size-5" />
          </Button>
          <Brand />
        </header>
      ) : (
        <aside
          data-testid="sidebar"
          data-collapsed={collapsed}
          className={cn(
            "h-full shrink-0 motion-safe:transition-[width] motion-safe:duration-150",
            collapsed ? "w-[var(--sidebar-width-collapsed)]" : "w-[var(--sidebar-width)]",
          )}
        >
          <SidebarBody
            navGroups={navGroups}
            collapsed={collapsed}
            activeKey={activeKey}
            renderLink={renderLink}
            onNavigate={notify}
            footer={footer?.(collapsed)}
            toggle={
              autoCollapsed ? null : (
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-expanded={!manualCollapsed}
                  aria-label={manualCollapsed ? t("shell.expand") : t("shell.collapse")}
                  onClick={() => {
                    setManualCollapsed((value) => !value);
                  }}
                  className={cn("hover:bg-background-hover", !collapsed && "ml-auto")}
                >
                  <PanelLeft aria-hidden="true" className="size-4" />
                </Button>
              )
            }
          />
        </aside>
      )}
      <div className="min-h-0 min-w-0 flex-1 sm:max-lg:px-2 sm:max-lg:pb-2 lg:py-3 lg:pr-3">
        <main
          id="main"
          tabIndex={-1}
          className="relative h-full overflow-x-hidden overflow-y-auto bg-surface outline-none [scrollbar-gutter:stable] sm:rounded-sheet lg:[--sticky-top:var(--page-header-height,var(--header-height))]"
        >
          <div className="mx-auto flex min-h-full w-full max-w-[1920px] min-w-0 flex-col gap-6 px-4 pb-8 lg:px-7">
            {children}
          </div>
        </main>
      </div>
      <Drawer
        open={mobile && menuOpen}
        onOpenChange={setMenuOpen}
        title={t("shell.menuTitle")}
        side="left"
        className="w-[272px]"
        flush
        headerHidden
        bodyClassName="bg-background"
      >
        <SidebarBody
          navGroups={navGroups}
          collapsed={false}
          activeKey={activeKey}
          renderLink={renderLink}
          footer={footer?.(false)}
          toggle={
            <Button
              variant="ghost"
              iconOnly
              aria-label={t("overlay.close")}
              onClick={() => {
                setMenuOpen(false);
              }}
              className="ml-auto text-foreground-nav hover:bg-background-hover"
            >
              <X aria-hidden="true" className="size-5" />
            </Button>
          }
          onNavigate={(key) => {
            notify(key);
            setMenuOpen(false);
          }}
        />
      </Drawer>
    </div>
  );
}

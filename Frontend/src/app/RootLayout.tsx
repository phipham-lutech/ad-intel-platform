import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { AppShell } from "../components/AppShell";
import { AccountMenu } from "../features/account/AccountMenu";
import { AuthGate } from "../features/auth/AuthGate";
import { LOGIN_PATH, TWO_FACTOR_PATH } from "../features/auth/paths";

import { useKeptFilters } from "./keptFilters";
import { activeKeyFor, permissionsFor, toAppPath, visibleGroups } from "./nav";
import { NoAccess } from "./NoAccess";
import { useAccess } from "./permissions";
import { SidebarStatus } from "./SidebarStatus";
import { useUrlFilters } from "./urlFilters";

import type { NavGroup, NavLinkRenderer } from "../components/AppShell";
import type { NavGroupDefinition } from "./nav";

// The page on screen: the target only once its route has loaded.
const useShownPathname = (): string =>
  useRouterState({ select: (state) => state.resolvedLocation?.pathname ?? state.location.pathname });

// #main scrolls, not the window, so a new page would open at the old page's position. Changes of the search alone
// (filters, tabs, drawers) keep it.
const useScrollToTopOnNewPage = (): void => {
  const shown = useShownPathname();
  useEffect(() => {
    const main = document.getElementById("main");
    if (main) main.scrollTop = 0;
  }, [shown]);
};

function ShellLayout() {
  const { t } = useTranslation("common");
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  useScrollToTopOnNewPage();
  const { filters } = useUrlFilters();
  const keptFiltersFor = useKeptFilters();
  const access = useAccess();
  const groups = visibleGroups(access.canAny);
  const required = permissionsFor(pathname);
  const blocked = access.ready && required !== null && !access.canAny(required);

  const renderRouterLink: NavLinkRenderer = ({ item, className, ariaLabel, onClick, children }) => (
    <Link
      to={toAppPath(item.to)}
      search={keptFiltersFor(item.to)}
      activeOptions={{ exact: item.to === "/", includeSearch: false }}
      className={className}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      {children}
    </Link>
  );

  const toGroup = (group: NavGroupDefinition): NavGroup => ({
    key: group.key,
    label: t(group.labelKey),
    items: group.items.map((item) => ({
      key: item.key,
      to: item.to,
      icon: item.icon,
      label: t(item.labelKey),
    })),
  });

  return (
    <AppShell
      navGroups={groups.map(toGroup)}
      activeKey={activeKeyFor(pathname)}
      renderLink={renderRouterLink}
      footer={(collapsed) => (
        <>
          <SidebarStatus filters={filters} collapsed={collapsed} />
          <AccountMenu collapsed={collapsed} />
        </>
      )}
    >
      {blocked ? <NoAccess fallback={groups[0]?.items[0]} /> : <Outlet />}
    </AppShell>
  );
}

export function RootLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const shown = useShownPathname();
  // Until /login has loaded, the outlet still holds the page the visitor was sent away from. Rendering it outside the
  // AuthGate mounts that page signed out, and its own search update pulls the URL back and wraps the redirect in
  // itself.
  if (pathname === LOGIN_PATH) return shown === LOGIN_PATH ? <Outlet /> : null;
  return <AuthGate>{pathname === TWO_FACTOR_PATH ? <Outlet /> : <ShellLayout />}</AuthGate>;
}

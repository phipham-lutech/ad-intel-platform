import { Link, Outlet, useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { AppShell } from "../components/AppShell";
import { FilterBar } from "../components/FilterBar";
import { filtersToSearch, parseFilters } from "../components/filters";
import { AccountMenu } from "../features/account/AccountMenu";
import { AuthGate } from "../features/auth/AuthGate";
import { LOGIN_PATH, TWO_FACTOR_PATH } from "../features/auth/paths";

import { useApps } from "./api";
import { HeaderStatus } from "./HeaderStatus";
import { activeKeyFor, permissionsFor, toAppPath, visibleGroups } from "./nav";
import { NoAccess } from "./NoAccess";
import { useAccess } from "./permissions";

import type { NavGroup, NavLinkRenderer } from "../components/AppShell";
import type { FilterSearch, FilterState } from "../components/filters";
import type { NavGroupDefinition } from "./nav";

const CAMPAIGNS_PATH = "/campaigns";

const renderRouterLink: NavLinkRenderer = ({ item, className, ariaLabel, onClick, children }) => (
  <Link
    to={toAppPath(item.to)}
    activeOptions={{ exact: item.to === "/" }}
    className={className}
    aria-label={ariaLabel}
    onClick={onClick}
  >
    {children}
  </Link>
);

function ShellLayout() {
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const search: Record<string, unknown> = useSearch({ strict: false });
  const filters = parseFilters(search);
  const apps = useApps();
  const access = useAccess();
  const groups = visibleGroups(access.canAny);
  const required = permissionsFor(pathname);
  const blocked = access.ready && required !== null && !access.canAny(required);

  const toGroup = (group: NavGroupDefinition): NavGroup => ({
    key: group.key,
    label: t(group.labelKey),
    items: group.items.map((item) => ({
      key: item.key,
      to: item.to,
      icon: item.icon,
      tone: item.tone,
      label: t(item.labelKey),
    })),
  });

  const onFiltersChange = (next: FilterState): void => {
    void navigate({ to: ".", search: (previous: FilterSearch) => ({ ...previous, ...filtersToSearch(next) }) });
  };

  return (
    <AppShell
      navGroups={groups.map(toGroup)}
      activeKey={activeKeyFor(pathname)}
      renderLink={renderRouterLink}
      filters={
        blocked || pathname === CAMPAIGNS_PATH ? null : (
          <FilterBar value={filters} onChange={onFiltersChange} apps={apps.data ?? []} />
        )
      }
      headerRight={<HeaderStatus filters={filters} />}
      account={<AccountMenu />}
    >
      {blocked ? <NoAccess fallback={groups[0]?.items[0]} /> : <Outlet />}
    </AppShell>
  );
}

export function RootLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const shown = useRouterState({ select: (state) => state.resolvedLocation?.pathname ?? state.location.pathname });
  // Until /login has loaded, the outlet still holds the page the visitor was sent away from. Rendering it outside the
  // AuthGate mounts that page signed out, and its own search update pulls the URL back and wraps the redirect in
  // itself.
  if (pathname === LOGIN_PATH) return shown === LOGIN_PATH ? <Outlet /> : null;
  return <AuthGate>{pathname === TWO_FACTOR_PATH ? <Outlet /> : <ShellLayout />}</AuthGate>;
}

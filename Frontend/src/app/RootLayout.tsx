import { Link, Outlet, useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { AppShell } from "../components/AppShell";
import { FilterBar } from "../components/FilterBar";
import { filtersToSearch, parseFilters } from "../components/filters";
import { AuthGate } from "../features/auth/AuthGate";
import { LOGIN_PATH, TWO_FACTOR_PATH } from "../features/auth/paths";

import { useApps, useMe } from "./api";
import { HeaderStatus } from "./HeaderStatus";
import { activeKeyFor, FOOTER_NAV, MAIN_NAV, toAppPath } from "./nav";

import type { NavLinkRenderer, NavItem } from "../components/AppShell";
import type { FilterSearch, FilterState } from "../components/filters";
import type { NavDefinition } from "./nav";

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
  const me = useMe();

  const toItem = (definition: NavDefinition): NavItem => ({
    key: definition.key,
    to: definition.to,
    icon: definition.icon,
    label: t(definition.labelKey),
  });

  const onFiltersChange = (next: FilterState): void => {
    void navigate({ to: ".", search: (previous: FilterSearch) => ({ ...previous, ...filtersToSearch(next) }) });
  };

  return (
    <AppShell
      navItems={MAIN_NAV.map(toItem)}
      footerItems={FOOTER_NAV.map(toItem)}
      activeKey={activeKeyFor(pathname)}
      renderLink={renderRouterLink}
      user={me.data ? { name: me.data.display_name, role: me.data.roles[0] ?? "" } : undefined}
      filters={<FilterBar value={filters} onChange={onFiltersChange} apps={apps.data ?? []} />}
      headerRight={<HeaderStatus filters={filters} />}
    >
      <Outlet />
    </AppShell>
  );
}

export function RootLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname === LOGIN_PATH) return <Outlet />;
  return <AuthGate>{pathname === TWO_FACTOR_PATH ? <Outlet /> : <ShellLayout />}</AuthGate>;
}

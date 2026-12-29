import { createRoute, lazyRouteComponent } from "@tanstack/react-router";

import { AccessShell } from "./AccessShell";

import type { AnyRoute } from "@tanstack/react-router";

export const createAccessRoutes = <TParent extends AnyRoute>(parent: TParent) => {
  const shell = createRoute({ getParentRoute: () => parent, id: "settings-access", component: AccessShell });
  const users = createRoute({
    getParentRoute: () => shell,
    path: "/settings/users",
    component: lazyRouteComponent(() => import("../users/UsersPage"), "UsersPage"),
  });
  const teams = createRoute({
    getParentRoute: () => shell,
    path: "/settings/teams",
    component: lazyRouteComponent(() => import("../teams/TeamsPage"), "TeamsPage"),
  });
  const roles = createRoute({
    getParentRoute: () => shell,
    path: "/settings/roles",
    component: lazyRouteComponent(() => import("../roles/RolesPage"), "RolesPage"),
  });
  const security = createRoute({
    getParentRoute: () => shell,
    path: "/settings/security",
    component: lazyRouteComponent(() => import("../security/SecurityPage"), "SecurityPage"),
  });
  const audit = createRoute({
    getParentRoute: () => shell,
    path: "/settings/audit",
    component: lazyRouteComponent(() => import("../audit/AuditPage"), "AuditPage"),
  });
  const apiKeys = createRoute({
    getParentRoute: () => shell,
    path: "/settings/api-keys",
    component: lazyRouteComponent(() => import("../api-keys/ApiKeysPage"), "ApiKeysPage"),
  });
  return shell.addChildren([users, teams, roles, security, audit, apiKeys]);
};

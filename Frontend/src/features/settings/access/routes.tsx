import { createRoute, lazyRouteComponent } from "@tanstack/react-router";

import { AccessShell } from "./AccessShell";

import type { AppRootRoute } from "../../../app/router";

export const createAccessRoutes = (parent: AppRootRoute) => {
  const shell = createRoute({ getParentRoute: () => parent, id: "settings-access", component: AccessShell });
  return shell.addChildren([
    createRoute({
      getParentRoute: () => shell,
      path: "/settings/users",
      component: lazyRouteComponent(() => import("../users/UsersPage"), "UsersPage"),
    }),
    createRoute({
      getParentRoute: () => shell,
      path: "/settings/roles",
      component: lazyRouteComponent(() => import("../roles/RolesPage"), "RolesPage"),
    }),
    createRoute({
      getParentRoute: () => shell,
      path: "/settings/security",
      component: lazyRouteComponent(() => import("../security/SecurityPage"), "SecurityPage"),
    }),
    createRoute({
      getParentRoute: () => shell,
      path: "/settings/audit",
      component: lazyRouteComponent(() => import("../audit/AuditPage"), "AuditPage"),
    }),
    createRoute({
      getParentRoute: () => shell,
      path: "/settings/api-keys",
      component: lazyRouteComponent(() => import("../api-keys/ApiKeysPage"), "ApiKeysPage"),
    }),
  ]);
};

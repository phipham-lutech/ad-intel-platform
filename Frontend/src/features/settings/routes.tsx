import { createRoute, lazyRouteComponent } from "@tanstack/react-router";

import type { AnyRoute } from "@tanstack/react-router";

export const createSettingsRoutes = <TParent extends AnyRoute>(parent: TParent) => [
  createRoute({
    getParentRoute: () => parent,
    path: "/settings",
    component: lazyRouteComponent(() => import("./connections/form-kit/SettingsHome"), "SettingsHome"),
  }),
  createRoute({
    getParentRoute: () => parent,
    path: "/settings/connections",
    component: lazyRouteComponent(() => import("./connections/ConnectionsPage"), "ConnectionsPage"),
  }),
  createRoute({
    getParentRoute: () => parent,
    path: "/settings/ai-models",
    component: lazyRouteComponent(() => import("./ai-models/AiModelsPage"), "AiModelsPage"),
  }),
  createRoute({
    getParentRoute: () => parent,
    path: "/settings/apps",
    component: lazyRouteComponent(() => import("./apps/AppsPage"), "AppsPage"),
  }),
  createRoute({
    getParentRoute: () => parent,
    path: "/settings/naming",
    component: lazyRouteComponent(() => import("./naming/NamingPage"), "NamingPage"),
  }),
  createRoute({
    getParentRoute: () => parent,
    path: "/settings/formula",
    component: lazyRouteComponent(() => import("./formula/FormulaPage"), "FormulaPage"),
  }),
  createRoute({
    getParentRoute: () => parent,
    path: "/settings/fx",
    component: lazyRouteComponent(() => import("./fx/FxPage"), "FxPage"),
  }),
];

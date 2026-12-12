import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  retainSearchParams,
} from "@tanstack/react-router";

import { filtersToSearch, parseFilters } from "../components/filters";
import { LOGIN_PATH, TWO_FACTOR_PATH } from "../features/auth/paths";
import { createSettingsRoutes } from "../features/settings/routes";

import { PlaceholderPage } from "./pages/PlaceholderPage";
import { RootLayout } from "./RootLayout";

import type { FilterSearch } from "../components/filters";
import type { AppPath } from "./nav";
import type { RouterHistory } from "@tanstack/react-router";

const FILTER_KEYS: (keyof FilterSearch)[] = ["app", "os", "platform", "range"];

const rootRoute = createRootRoute({
  component: RootLayout,
  validateSearch: (search: Record<string, unknown>): FilterSearch => filtersToSearch(parseFilters(search)),
  search: { middlewares: [retainSearchParams<FilterSearch>(FILTER_KEYS)] },
});

const page = (path: AppPath, titleKey: string) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    component: () => <PlaceholderPage titleKey={titleKey} />,
  });

const insightsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/insights",
  component: lazyRouteComponent(() => import("../features/insights/InsightsPage"), "InsightsPage"),
});

const devComponentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/dev/components",
  component: lazyRouteComponent(() => import("./dev/ComponentGallery"), "ComponentGallery"),
});

const creativesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/creatives",
  component: lazyRouteComponent(() => import("../features/creatives/CreativesPage"), "CreativesPage"),
});

const creativeDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/creatives/$creativeId",
  component: lazyRouteComponent(() => import("../features/creatives/CreativeDetailPage"), "CreativeDetailPage"),
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: LOGIN_PATH,
  component: lazyRouteComponent(() => import("../features/auth/LoginPage"), "LoginPage"),
});

const twoFactorRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: TWO_FACTOR_PATH,
  component: lazyRouteComponent(() => import("../features/auth/TwoFactorSetupPage"), "TwoFactorSetupPage"),
});

const stepUpDemoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/dev/step-up",
  component: lazyRouteComponent(() => import("../features/auth/dev/StepUpDemoPage"), "StepUpDemoPage"),
});

const dataHealthRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/health",
  component: lazyRouteComponent(() => import("../features/data-health/DataHealthPage"), "DataHealthPage"),
});

const routeTree = rootRoute.addChildren([
  page("/", "nav.overview"),
  page("/campaigns", "nav.campaigns"),
  creativesRoute,
  creativeDetailRoute,
  insightsRoute,
  dataHealthRoute,
  ...createSettingsRoutes(rootRoute),
  devComponentsRoute,
  loginRoute,
  twoFactorRoute,
  stepUpDemoRoute,
]);

interface RouterOptions {
  initialEntries?: string[];
}

export const createAppRouter = (options: RouterOptions = {}) => {
  const history: RouterHistory | undefined = options.initialEntries
    ? createMemoryHistory({ initialEntries: options.initialEntries })
    : undefined;
  return createRouter(history ? { routeTree, history } : { routeTree });
};

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

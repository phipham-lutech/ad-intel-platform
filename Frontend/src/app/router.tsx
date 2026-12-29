import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  retainSearchParams,
} from "@tanstack/react-router";

import { filtersToSearch, parseFilters } from "../components/filters";
import { PROFILE_PATH } from "../features/account/paths";
import { LOGIN_PATH, TWO_FACTOR_PATH } from "../features/auth/paths";
import { CampaignDetailPage } from "../features/campaigns/CampaignDetailPage";
import { CampaignsPage } from "../features/campaigns/CampaignsPage";
import { isKnownAttribute } from "../features/creatives/attributes";
import { DEFAULT_INSIGHTS_TAB, parseInsightsTab } from "../features/insights/tabs";
import { OverviewPage } from "../features/overview/OverviewPage";
import { createAccessRoutes } from "../features/settings/access/routes";
import { createSettingsRoutes } from "../features/settings/routes";

import { RootLayout } from "./RootLayout";
import { RouteError } from "./RouteError";
import { parseListSearch, parseRowId } from "./urlFilters";

import type { FilterSearch } from "../components/filters";
import type { InsightsTab } from "../features/insights/tabs";
import type { ListSearch } from "./urlFilters";
import type { RouterHistory } from "@tanstack/react-router";

const FILTER_KEYS: (keyof FilterSearch)[] = ["app", "os", "platform", "range", "from", "to"];

const rootRoute = createRootRoute({
  component: RootLayout,
  validateSearch: (search: Record<string, unknown>): FilterSearch => filtersToSearch(parseFilters(search)),
  search: { middlewares: [retainSearchParams<FilterSearch>(FILTER_KEYS)] },
});

const overviewRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: OverviewPage });

interface CampaignsSearch extends ListSearch {
  campaign?: string | undefined;
}

const campaignsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/campaigns",
  component: CampaignsPage,
  validateSearch: (search: Record<string, unknown>): CampaignsSearch => {
    const campaign = parseRowId(search["campaign"]);
    return { ...(campaign === undefined ? {} : { campaign }), ...parseListSearch(search) };
  },
});
const campaignDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/campaigns/$campaignId",
  component: CampaignDetailPage,
});

interface InsightsSearch {
  tab?: InsightsTab | undefined;
}

const insightsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/insights",
  validateSearch: (search: Record<string, unknown>): InsightsSearch => {
    const tab = parseInsightsTab(search["tab"]);
    return tab === DEFAULT_INSIGHTS_TAB ? {} : { tab };
  },
  component: lazyRouteComponent(() => import("../features/insights/InsightsPage"), "InsightsPage"),
});

interface CreativesSearch extends ListSearch {
  creative?: string | undefined;
  attribute?: string | undefined;
  attribute_value?: string | undefined;
  view?: "grid" | undefined;
}

const MAX_ATTRIBUTE_VALUE_LENGTH = 64;

const parseAttributeSearch = (search: Record<string, unknown>): CreativesSearch => {
  const { attribute, attribute_value: value } = search;
  if (typeof attribute !== "string" || !isKnownAttribute(attribute)) return {};
  return {
    attribute,
    ...(typeof value === "string" && value.trim() !== ""
      ? { attribute_value: value.slice(0, MAX_ATTRIBUTE_VALUE_LENGTH) }
      : {}),
  };
};

const creativesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/creatives",
  validateSearch: (search: Record<string, unknown>): CreativesSearch => {
    const creative = parseRowId(search["creative"]);
    return {
      ...(creative === undefined ? {} : { creative }),
      ...parseListSearch(search),
      ...parseAttributeSearch(search),
      ...(search["view"] === "grid" ? { view: "grid" } : {}),
    };
  },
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

// Left out of the production bundle: Vite drops this branch and the chunks it imports.
const devRoutes = import.meta.env.DEV
  ? [
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/components",
        component: lazyRouteComponent(() => import("./dev/ComponentGallery"), "ComponentGallery"),
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/step-up",
        component: lazyRouteComponent(() => import("../features/auth/dev/StepUpDemoPage"), "StepUpDemoPage"),
      }),
    ]
  : [];

const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: PROFILE_PATH,
  component: lazyRouteComponent(() => import("../features/account/ProfilePage"), "ProfilePage"),
});

const dataHealthRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/health",
  component: lazyRouteComponent(() => import("../features/data-health/DataHealthPage"), "DataHealthPage"),
});

const routeTree = rootRoute.addChildren([
  overviewRoute,
  campaignsRoute,
  campaignDetailRoute,
  creativesRoute,
  creativeDetailRoute,
  insightsRoute,
  dataHealthRoute,
  profileRoute,
  ...createSettingsRoutes(rootRoute),
  createAccessRoutes(rootRoute),
  loginRoute,
  twoFactorRoute,
  ...devRoutes,
]);

interface RouterOptions {
  initialEntries?: string[];
}

export const createAppRouter = (options: RouterOptions = {}) => {
  const history: RouterHistory | undefined = options.initialEntries
    ? createMemoryHistory({ initialEntries: options.initialEntries })
    : undefined;
  // Pointing at a link fetches the chunk of its screen, so the click does not wait for it. No route loads data.
  const config = { routeTree, defaultErrorComponent: RouteError, defaultPreload: "intent" as const };
  return createRouter(history ? { ...config, history } : config);
};

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import type { RouterHistory } from "@tanstack/react-router";

function OverviewPage() {
  const { t } = useTranslation("common");
  return (
    <main className="p-6">
      <h1 className="text-page text-foreground">{t("nav.overview")}</h1>
    </main>
  );
}

const rootRoute = createRootRoute({ component: Outlet });
const overviewRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: OverviewPage });
const routeTree = rootRoute.addChildren([overviewRoute]);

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

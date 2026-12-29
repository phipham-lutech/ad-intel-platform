import { isPermissionKey, PERMISSION_KEYS } from "@adintel/shared";
import { Controller, Delete, Get, Patch, Post, Put } from "@nestjs/common";

import { applicationControllers, collectRoutes, routesWithAccess, undeclaredRoutes } from "./route-scanner";
import { AuthController } from "../../src/modules/iam/auth/auth.controller";
import { Authenticated, Public, RequirePermission } from "../../src/modules/iam/rbac/access.decorators";
import { createRbacTestApp } from "../../src/modules/iam/rbac/testing/rbac-test-app";
import { buildOpenApiDocument } from "../../src/openapi/document";

import type { RbacTestApp } from "../../src/modules/iam/rbac/testing/rbac-test-app";

// The only routes that may be reached without a session. Adding a route here is a security decision: do it on purpose.
// MetricsController.metrics is the Prometheus scrape; it guards itself with the optional METRICS_TOKEN bearer token.
const PUBLIC_ROUTES = ["AuthController.login", "HealthController.healthz", "MetricsController.metrics"];

// Routes served outside the API prefix, so they are not operations of the OpenAPI document.
const ROUTES_OUTSIDE_API_PREFIX = ["HealthController.healthz", "MetricsController.metrics"];

describe("every route declares who may call it", () => {
  let t: RbacTestApp;
  let routes: ReturnType<typeof collectRoutes>;

  beforeAll(async () => {
    t = await createRbacTestApp({ fullApp: true });
    routes = collectRoutes(applicationControllers(t.app));
  });

  afterAll(async () => {
    await t.app.close();
  });

  it("finds every route of the application: the API operations plus health check and metrics", () => {
    const operations = Object.values(buildOpenApiDocument(t.app).paths).flatMap((item) =>
      Object.keys(item as object).filter((key) => ["get", "post", "put", "patch", "delete"].includes(key)),
    );
    expect(routes).toHaveLength(operations.length + ROUTES_OUTSIDE_API_PREFIX.length);
    expect(routes.map((route) => route.controller)).toEqual(
      expect.arrayContaining([
        "AuthController",
        "HealthController",
        "MetricsController",
        "PermissionsController",
        "UsersController",
        "RolesController",
        "SecuritySettingsController",
        "ApiKeysController",
      ]),
    );
  });

  it("has no route without @RequirePermission, @Authenticated or @Public", () => {
    expect(undeclaredRoutes(routes)).toEqual([]);
  });

  it("keeps the list of public routes to login, the health check and the metrics scrape", () => {
    expect(routesWithAccess(routes, "public").sort()).toEqual(PUBLIC_ROUTES);
  });

  it("declares only permissions that exist in the catalog, and uses every one of them", () => {
    const used = new Set<string>();
    for (const route of routes) {
      if (route.access?.kind !== "permission") continue;
      expect(route.access.anyOf.length).toBeGreaterThan(0);
      for (const key of route.access.anyOf) {
        expect(isPermissionKey(key)).toBe(true);
        used.add(key);
      }
    }
    expect(PERMISSION_KEYS.filter((key) => !used.has(key))).toEqual([]);
  });

  it("covers the controller of the auth module that the rbac module does not own", () => {
    expect(collectRoutes([AuthController]).map((route) => route.access?.kind)).toEqual([
      "public",
      "authenticated",
      "authenticated",
      "authenticated",
      "authenticated",
    ]);
  });
});

describe("the architecture test catches a route that declares no access rule", () => {
  @Controller("fixture")
  class Declared {
    @Public()
    @Get("a")
    a(): string {
      return "a";
    }

    @Authenticated()
    @Post("b")
    b(): string {
      return "b";
    }

    @RequirePermission("audit.view")
    @Delete("c")
    c(): string {
      return "c";
    }
  }

  @Controller("fixture")
  class Forgotten {
    @RequirePermission("audit.view")
    @Get("ok")
    ok(): string {
      return "ok";
    }

    @Put("forgot-put")
    forgotPut(): string {
      return "forgotPut";
    }

    @Patch("forgot-patch")
    forgotPatch(): string {
      return "forgotPatch";
    }

    helper(): string {
      return "helper";
    }
  }

  @Public()
  @Controller("fixture")
  class WholeControllerPublic {
    @Get("x")
    x(): string {
      return "x";
    }
  }

  it("accepts routes that declare an access rule on the method or the class", () => {
    expect(undeclaredRoutes(collectRoutes([Declared, WholeControllerPublic]))).toEqual([]);
  });

  it("reports every route that declares nothing and ignores methods that are not routes", () => {
    expect(undeclaredRoutes(collectRoutes([Declared, Forgotten]))).toEqual([
      "Forgotten.forgotPut",
      "Forgotten.forgotPatch",
    ]);
  });
});

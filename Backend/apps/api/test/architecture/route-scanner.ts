import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { MetadataScanner, ModulesContainer } from "@nestjs/core";

import { readRouteAccess } from "../../src/modules/iam/rbac/access.decorators";

import type { RouteAccess } from "../../src/modules/iam/rbac/access.decorators";
import type { Type } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";

export interface RouteInfo {
  controller: string;
  handler: string;
  access: RouteAccess | undefined;
}

type Handler = (...args: never[]) => unknown;

export function collectRoutes(controllers: Iterable<Type<unknown>>): RouteInfo[] {
  const scanner = new MetadataScanner();
  const routes: RouteInfo[] = [];
  for (const controller of controllers) {
    const prototype = controller.prototype as Record<string, unknown>;
    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = prototype[name] as Handler;
      const isRoute =
        Reflect.getMetadata(PATH_METADATA, handler) !== undefined &&
        Reflect.getMetadata(METHOD_METADATA, handler) !== undefined;
      if (isRoute)
        routes.push({ controller: controller.name, handler: name, access: readRouteAccess(handler, controller) });
    }
  }
  return routes;
}

// Every controller registered anywhere in the running application, found the same way Nest routes requests.
export function applicationControllers(app: INestApplication): Type<unknown>[] {
  const controllers = new Set<Type<unknown>>();
  for (const moduleRef of app.get(ModulesContainer).values()) {
    for (const wrapper of moduleRef.controllers.values()) {
      if (typeof wrapper.metatype === "function") controllers.add(wrapper.metatype as Type<unknown>);
    }
  }
  return [...controllers];
}

export function undeclaredRoutes(routes: readonly RouteInfo[]): string[] {
  return routes.filter((route) => route.access === undefined).map((route) => `${route.controller}.${route.handler}`);
}

export function routesWithAccess(routes: readonly RouteInfo[], kind: RouteAccess["kind"]): string[] {
  return routes.filter((route) => route.access?.kind === kind).map((route) => `${route.controller}.${route.handler}`);
}

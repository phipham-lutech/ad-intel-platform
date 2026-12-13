import "reflect-metadata";

import { isPermissionKey } from "@adintel/shared";

import type { PermissionKey } from "@adintel/shared";

export const ROUTE_ACCESS_METADATA = "adintel:route-access";

export type RouteAccess =
  { kind: "public" } | { kind: "authenticated" } | { kind: "permission"; anyOf: readonly PermissionKey[] };

type AccessDecorator = ClassDecorator & MethodDecorator;

// Every route must carry exactly one declaration, on the handler or on its controller class. A route without one is
// refused by the global guard and fails the architecture test.
function declare(access: RouteAccess): AccessDecorator {
  const decorator = (target: object, _property?: string | symbol, descriptor?: PropertyDescriptor): void => {
    const holder = (descriptor?.value ?? target) as object;
    if (Reflect.hasOwnMetadata(ROUTE_ACCESS_METADATA, holder)) {
      throw new Error(
        "conflicting access declarations: a route takes exactly one of Public, Authenticated, RequirePermission",
      );
    }
    Reflect.defineMetadata(ROUTE_ACCESS_METADATA, access, holder);
  };
  return decorator;
}

export const Public = (): AccessDecorator => declare({ kind: "public" });

export const Authenticated = (): AccessDecorator => declare({ kind: "authenticated" });

// One key is the usual case. Several keys mean any of them is enough to reach the handler; the handler itself must
// then check which one the request needs.
export function RequirePermission(...anyOf: [PermissionKey, ...PermissionKey[]]): AccessDecorator {
  if (anyOf.length === 0) throw new Error("RequirePermission needs at least one permission");
  for (const key of anyOf) {
    if (!isPermissionKey(key)) throw new Error(`RequirePermission: ${String(key)} is not in the permission catalog`);
  }
  return declare({ kind: "permission", anyOf: [...new Set(anyOf)] });
}

export function readRouteAccess(handler: object, controller: object): RouteAccess | undefined {
  const onHandler = Reflect.getOwnMetadata(ROUTE_ACCESS_METADATA, handler) as RouteAccess | undefined;
  if (onHandler !== undefined) return onHandler;
  return Reflect.getMetadata(ROUTE_ACCESS_METADATA, controller) as RouteAccess | undefined;
}

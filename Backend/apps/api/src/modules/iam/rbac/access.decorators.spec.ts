import { Controller, Get } from "@nestjs/common";

import { Authenticated, Public, readRouteAccess, RequirePermission } from "./access.decorators";

function handlerOf(controller: new () => object, name: string): (...args: never[]) => unknown {
  const handler = (controller.prototype as Record<string, unknown>)[name];
  if (typeof handler !== "function") throw new Error(`no handler ${name}`);
  return handler as (...args: never[]) => unknown;
}

describe("route access declarations", () => {
  it("reads a permission declared on a method", () => {
    @Controller()
    class Sample {
      @RequirePermission("connections.manage")
      @Get("a")
      a(): string {
        return "a";
      }
    }
    expect(readRouteAccess(handlerOf(Sample, "a"), Sample)).toEqual({
      kind: "permission",
      anyOf: ["connections.manage"],
    });
  });

  it("reads public and authenticated declarations", () => {
    @Controller()
    class Sample {
      @Public()
      @Get("a")
      a(): string {
        return "a";
      }

      @Authenticated()
      @Get("b")
      b(): string {
        return "b";
      }
    }
    expect(readRouteAccess(handlerOf(Sample, "a"), Sample)).toEqual({ kind: "public" });
    expect(readRouteAccess(handlerOf(Sample, "b"), Sample)).toEqual({ kind: "authenticated" });
  });

  it("falls back to the class declaration and lets a method override it", () => {
    @Public()
    @Controller()
    class Sample {
      @Get("a")
      a(): string {
        return "a";
      }

      @RequirePermission("audit.view")
      @Get("b")
      b(): string {
        return "b";
      }
    }
    expect(readRouteAccess(handlerOf(Sample, "a"), Sample)).toEqual({ kind: "public" });
    expect(readRouteAccess(handlerOf(Sample, "b"), Sample)).toEqual({ kind: "permission", anyOf: ["audit.view"] });
  });

  it("reports no declaration for an undeclared route", () => {
    @Controller()
    class Sample {
      @Get("a")
      a(): string {
        return "a";
      }
    }
    expect(readRouteAccess(handlerOf(Sample, "a"), Sample)).toBeUndefined();
  });

  it("accepts several permissions as any-of", () => {
    @Controller()
    class Sample {
      @RequirePermission("campaigns.request_recommendation", "creatives.request_recommendation")
      @Get("a")
      a(): string {
        return "a";
      }
    }
    expect(readRouteAccess(handlerOf(Sample, "a"), Sample)).toEqual({
      kind: "permission",
      anyOf: ["campaigns.request_recommendation", "creatives.request_recommendation"],
    });
  });

  it("rejects a key that is not in the catalog when the class is loaded", () => {
    expect(() => {
      class Sample {
        @RequirePermission("connections.delete" as never)
        a(): string {
          return "a";
        }
      }
      return Sample;
    }).toThrow(/connections\.delete/);
  });

  it("rejects an empty permission list", () => {
    expect(() => {
      class Sample {
        @RequirePermission(...([] as unknown as ["overview.view"]))
        a(): string {
          return "a";
        }
      }
      return Sample;
    }).toThrow(/at least one/);
  });

  it("rejects two declarations on the same route", () => {
    expect(() => {
      class Sample {
        @Public()
        @RequirePermission("overview.view")
        a(): string {
          return "a";
        }
      }
      return Sample;
    }).toThrow(/conflicting/);
    expect(() => {
      @Public()
      @Authenticated()
      class Sample {}
      return Sample;
    }).toThrow(/conflicting/);
  });
});

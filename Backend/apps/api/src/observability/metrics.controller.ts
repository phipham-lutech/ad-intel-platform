import { timingSafeEqual } from "node:crypto";

import { Controller, Get, Header, Headers, Inject, UnauthorizedException } from "@nestjs/common";

import { METRICS_REGISTRY, METRICS_TOKEN } from "./observability.tokens";
import { Public } from "../modules/iam/rbac/access.decorators";

import type { Registry } from "@adintel/shared";

const PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";

function sameToken(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Public to the session guard on purpose: a Prometheus scraper has no session. The optional METRICS_TOKEN
// bearer token below is the access control for this route.
@Public()
@Controller()
export class MetricsController {
  constructor(
    @Inject(METRICS_REGISTRY) private readonly registry: Registry,
    @Inject(METRICS_TOKEN) private readonly token: string | null,
  ) {}

  @Get("metrics")
  @Header("Content-Type", PROMETHEUS_CONTENT_TYPE)
  @Header("Cache-Control", "no-store")
  async metrics(@Headers("authorization") authorization: string | undefined): Promise<string> {
    if (this.token !== null) {
      const presented = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : "";
      if (!sameToken(presented, this.token)) throw new UnauthorizedException();
    }
    return this.registry.metrics();
  }
}

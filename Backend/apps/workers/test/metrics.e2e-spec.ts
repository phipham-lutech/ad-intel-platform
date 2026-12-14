import { createMetricsRegistry, IngestionMetrics, METRIC_NAMES } from "@adintel/shared";
import request from "supertest";

import { HealthServer } from "../src/health.server";

describe("workers GET /metrics", () => {
  const registry = createMetricsRegistry("workers");
  const ingestion = new IngestionMetrics(registry);
  ingestion.observe("hot", 12, "completed");
  let open: HealthServer;
  let guarded: HealthServer;

  beforeAll(async () => {
    open = new HealthServer(0, { metrics: () => registry.metrics(), token: null });
    guarded = new HealthServer(0, { metrics: () => registry.metrics(), token: "scrape-token-value" });
    await open.onModuleInit();
    await guarded.onModuleInit();
  });

  afterAll(async () => {
    await open.onModuleDestroy();
    await guarded.onModuleDestroy();
  });

  it("serves prometheus text with the ingestion metrics", async () => {
    const response = await request(open.httpServer()).get("/metrics");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/plain");
    expect(response.text).toContain(`${METRIC_NAMES.ingestionLatency}_count{service="workers",tier="hot"} 1`);
  });

  it("requires the bearer token when one is configured, but never for /healthz", async () => {
    expect((await request(guarded.httpServer()).get("/metrics")).status).toBe(401);
    const ok = await request(guarded.httpServer()).get("/metrics").set("authorization", "Bearer scrape-token-value");
    expect(ok.status).toBe(200);
    expect((await request(guarded.httpServer()).get("/healthz")).status).toBe(200);
  });

  it("answers 404 for /metrics when the server has no registry", async () => {
    const bare = new HealthServer(0);
    await bare.onModuleInit();
    try {
      expect((await request(bare.httpServer()).get("/metrics")).status).toBe(404);
    } finally {
      await bare.onModuleDestroy();
    }
  });
});

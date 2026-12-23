import { createMetricsRegistry, HttpMetrics, INGESTION_TIERS, IngestionMetrics, METRIC_NAMES } from "./metrics";
import { registerDataHealthMetrics, type QueryExecutor } from "./metrics-db";
import { registerStreamLagMetrics, type StreamSource } from "./metrics-stream";

function sampleOf(text: string, name: string, ...labels: string[]): number | undefined {
  const line = text
    .split("\n")
    .find((entry) => entry.startsWith(`${name}{`) && labels.every((label) => entry.includes(label)));
  return line === undefined ? undefined : Number(line.slice(line.lastIndexOf(" ") + 1));
}

describe("createMetricsRegistry", () => {
  it("adds default process metrics and a service label", async () => {
    const registry = createMetricsRegistry("api");
    const text = await registry.metrics();
    expect(text).toContain("process_cpu_user_seconds_total");
    expect(text).toContain('service="api"');
  });
});

describe("IngestionMetrics", () => {
  it("lists every tier before any job ran", async () => {
    const registry = createMetricsRegistry("workers");
    new IngestionMetrics(registry);
    const text = await registry.metrics();
    for (const tier of INGESTION_TIERS) {
      expect(sampleOf(text, `${METRIC_NAMES.ingestionLatency}_count`, `tier="${tier}"`)).toBe(0);
    }
  });

  it("observes latency by tier and counts job outcomes", async () => {
    const registry = createMetricsRegistry("workers");
    const metrics = new IngestionMetrics(registry);
    metrics.observe("hot", 42, "completed");
    metrics.observe("hot", 5, "failed");
    const text = await registry.metrics();
    expect(sampleOf(text, `${METRIC_NAMES.ingestionLatency}_count`, 'tier="hot"')).toBe(1);
    expect(sampleOf(text, `${METRIC_NAMES.ingestionLatency}_sum`, 'tier="hot"')).toBe(42);
    expect(sampleOf(text, METRIC_NAMES.ingestionJobs, 'outcome="failed"', 'tier="hot"')).toBe(1);
  });

  it("maps queue names to tiers", () => {
    expect(IngestionMetrics.tierOfQueue("delivery-today")).toBe("hot");
    expect(IngestionMetrics.tierOfQueue("delivery-hot")).toBe("hot");
    expect(IngestionMetrics.tierOfQueue("delivery-stabilize")).toBe("stabilization");
    expect(IngestionMetrics.tierOfQueue("cohort-maturity")).toBe("cohort_maturity");
    expect(IngestionMetrics.tierOfQueue("mmp-today")).toBe("mmp_hot");
    expect(IngestionMetrics.tierOfQueue("mmp-hot")).toBe("mmp_hot");
    expect(IngestionMetrics.tierOfQueue("fx-daily")).toBeNull();
  });
});

describe("registerDataHealthMetrics", () => {
  function executor(handler: (text: string) => unknown[]): QueryExecutor {
    return { query: (text) => Promise.resolve({ rows: handler(text) }) };
  }

  it("reports open gaps, open anomaly holds and AI cost per purpose from the database", async () => {
    const registry = createMetricsRegistry("api");
    registerDataHealthMetrics(
      registry,
      executor((text) => {
        if (text.includes("ingestion_watermarks")) return [{ value: "3" }];
        if (text.includes("anomaly_holds")) return [{ value: "2" }];
        return [{ purpose: "INSIGHT_DRAFT", value: "1.250000" }];
      }),
    );
    const text = await registry.metrics();
    expect(text).toMatch(new RegExp(`^${METRIC_NAMES.gapsOpen}\\{[^}]*\\} 3$`, "m"));
    expect(text).toMatch(new RegExp(`^${METRIC_NAMES.anomalyHoldsOpen}\\{[^}]*\\} 2$`, "m"));
    expect(sampleOf(text, METRIC_NAMES.aiCostDaily, 'purpose="INSIGHT_DRAFT"')).toBe(1.25);
    expect(sampleOf(text, METRIC_NAMES.aiCostDaily, 'purpose="EVALUATION_EXPLAIN"')).toBe(0);
    expect(sampleOf(text, METRIC_NAMES.aiCostDaily, 'purpose="CREATIVE_ATTRIBUTES"')).toBe(0);
  });

  it("keeps serving the other metrics and counts the error when a query fails", async () => {
    const registry = createMetricsRegistry("api");
    const errors: string[] = [];
    registerDataHealthMetrics(
      registry,
      {
        query: (text) =>
          text.includes("anomaly_holds")
            ? Promise.reject(new Error("db down"))
            : Promise.resolve({ rows: [{ value: "1" }] }),
      },
      (collector) => errors.push(collector),
    );
    await registry.metrics();
    const text = await registry.metrics();
    expect(text).toMatch(new RegExp(`^${METRIC_NAMES.gapsOpen}\\{[^}]*\\} 1$`, "m"));
    expect(sampleOf(text, METRIC_NAMES.collectErrors, 'collector="anomaly_holds_open"')).toBe(1);
    expect(new Set(errors)).toEqual(new Set(["anomaly_holds_open"]));
  });
});

describe("registerStreamLagMetrics", () => {
  it("reports lag and pending per consumer group, and the stream length when nobody consumes", async () => {
    const source: StreamSource = {
      groups: (stream) => Promise.resolve(stream === "ingest.raw" ? [{ name: "data-core", lag: 7, pending: 2 }] : []),
      length: (stream) => Promise.resolve(stream === "events" ? 4 : 0),
    };
    const registry = createMetricsRegistry("workers");
    registerStreamLagMetrics(registry, source, ["ingest.raw", "events"]);
    const text = await registry.metrics();
    expect(sampleOf(text, METRIC_NAMES.streamLag, 'stream="ingest.raw"')).toBe(7);
    expect(sampleOf(text, METRIC_NAMES.streamPending, 'group="data-core"')).toBe(2);
    expect(sampleOf(text, METRIC_NAMES.streamLag, 'group="(none)"', 'stream="events"')).toBe(4);
  });

  it("skips a group whose lag redis cannot compute", async () => {
    const source: StreamSource = {
      groups: () => Promise.resolve([{ name: "g", lag: null, pending: 1 }]),
      length: () => Promise.resolve(0),
    };
    const registry = createMetricsRegistry("workers");
    registerStreamLagMetrics(registry, source, ["s"]);
    const text = await registry.metrics();
    expect(sampleOf(text, METRIC_NAMES.streamLag)).toBe(undefined);
    expect(text).toContain(`# TYPE ${METRIC_NAMES.streamLag} gauge`);
  });
});

describe("HttpMetrics", () => {
  it("observes request duration by method, route pattern and status class", async () => {
    const registry = createMetricsRegistry("api");
    const metrics = new HttpMetrics(registry);
    metrics.observe("GET", "/api/v1/users/:id", 200, 0.02);
    metrics.observe("GET", "/api/v1/users/:id", 404, 0.01);
    const text = await registry.metrics();
    expect(sampleOf(text, `${METRIC_NAMES.httpDuration}_count`, 'route="/api/v1/users/:id"', 'status="2xx"')).toBe(1);
    expect(sampleOf(text, `${METRIC_NAMES.httpDuration}_count`, 'status="4xx"')).toBe(1);
  });
});

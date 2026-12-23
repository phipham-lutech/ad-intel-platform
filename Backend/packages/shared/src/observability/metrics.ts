import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";

export type { Registry };

export const INGESTION_TIERS = ["hot", "stabilization", "cohort_maturity", "mmp_hot"] as const;
export type IngestionTier = (typeof INGESTION_TIERS)[number];
export type JobOutcome = "completed" | "failed";

export const METRIC_NAMES = {
  ingestionLatency: "adintel_ingestion_latency_seconds",
  ingestionJobs: "adintel_ingestion_jobs_total",
  gapsOpen: "adintel_gaps_open",
  anomalyHoldsOpen: "adintel_anomaly_holds_open",
  streamLag: "adintel_redis_stream_lag",
  streamPending: "adintel_redis_stream_pending",
  aiCostDaily: "adintel_ai_cost_usd_daily",
  httpDuration: "adintel_http_request_duration_seconds",
  collectErrors: "adintel_metrics_collect_errors_total",
} as const;

const LATENCY_BUCKETS_SECONDS = [1, 5, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200, 14400];
const TIER_BY_QUEUE: Readonly<Record<string, IngestionTier>> = {
  "delivery-today": "hot",
  "delivery-hot": "hot",
  "delivery-stabilize": "stabilization",
  "cohort-maturity": "cohort_maturity",
  "mmp-today": "mmp_hot",
  "mmp-hot": "mmp_hot",
};

export function createMetricsRegistry(service: string): Registry {
  const registry = new Registry();
  registry.setDefaultLabels({ service });
  collectDefaultMetrics({ register: registry });
  return registry;
}

export function collectErrorCounter(registry: Registry): Counter<"collector"> {
  const existing = registry.getSingleMetric(METRIC_NAMES.collectErrors);
  if (existing instanceof Counter) return existing;
  return new Counter({
    name: METRIC_NAMES.collectErrors,
    help: "Scrape-time collectors that failed, by collector",
    labelNames: ["collector"],
    registers: [registry],
  });
}

// Latency is the time from a pull job entering its queue (scheduled, delayed or backfilled) until it finished.
export class IngestionMetrics {
  private readonly latency: Histogram<"tier">;
  private readonly jobs: Counter<"tier" | "outcome">;

  constructor(registry: Registry) {
    this.latency = new Histogram({
      name: METRIC_NAMES.ingestionLatency,
      help: "Seconds from enqueue to completion of an ingestion job, by Lookback Tier",
      labelNames: ["tier"],
      buckets: LATENCY_BUCKETS_SECONDS,
      registers: [registry],
    });
    this.jobs = new Counter({
      name: METRIC_NAMES.ingestionJobs,
      help: "Ingestion jobs finished, by Lookback Tier and outcome",
      labelNames: ["tier", "outcome"],
      registers: [registry],
    });
    for (const tier of INGESTION_TIERS) this.latency.zero({ tier });
  }

  static tierOfQueue(queue: string): IngestionTier | null {
    return Object.hasOwn(TIER_BY_QUEUE, queue) ? (TIER_BY_QUEUE[queue] ?? null) : null;
  }

  observe(tier: IngestionTier, seconds: number, outcome: JobOutcome): void {
    this.jobs.inc({ tier, outcome });
    if (outcome === "completed") this.latency.observe({ tier }, seconds);
  }
}

const HTTP_BUCKETS_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

// The route label is the route pattern, never the raw URL, so ids and query strings cannot blow up the series count.
export class HttpMetrics {
  private readonly duration: Histogram<"method" | "route" | "status">;

  constructor(registry: Registry) {
    this.duration = new Histogram({
      name: METRIC_NAMES.httpDuration,
      help: "HTTP request duration in seconds, by method, route pattern and status class",
      labelNames: ["method", "route", "status"],
      buckets: HTTP_BUCKETS_SECONDS,
      registers: [registry],
    });
  }

  observe(method: string, route: string, statusCode: number, seconds: number): void {
    const status = `${String(Math.trunc(statusCode / 100))}xx`;
    this.duration.observe({ method, route, status }, seconds);
  }
}

export interface GaugeSample {
  labels?: Record<string, string>;
  value: number;
}

export type CollectFailureHandler = (collector: string, error: unknown) => void;

// A gauge refreshed at scrape time. A failing loader keeps the last values out of the output, bumps the error counter
// and never fails the whole /metrics response.
export function scrapeGauge(
  registry: Registry,
  spec: { name: string; help: string; labelNames?: readonly string[]; collector: string },
  load: () => Promise<readonly GaugeSample[]>,
  onFailure: CollectFailureHandler = () => undefined,
): void {
  const errors = collectErrorCounter(registry);
  new Gauge({
    name: spec.name,
    help: spec.help,
    labelNames: [...(spec.labelNames ?? [])],
    registers: [registry],
    async collect() {
      try {
        const samples = await load();
        this.reset();
        for (const sample of samples) this.set(sample.labels ?? {}, sample.value);
      } catch (error) {
        errors.inc({ collector: spec.collector });
        onFailure(spec.collector, error);
      }
    },
  });
}

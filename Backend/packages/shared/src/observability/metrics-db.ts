import { METRIC_NAMES, scrapeGauge, type CollectFailureHandler } from "./metrics";

import type { Registry } from "prom-client";

export interface QueryExecutor {
  query(text: string, params?: readonly unknown[]): Promise<{ rows: readonly unknown[] }>;
}

export const AI_PURPOSES = ["EVALUATION_EXPLAIN", "INSIGHT_DRAFT", "CREATIVE_ATTRIBUTES"] as const;

const OPEN_GAPS_SQL = "SELECT count(*)::text AS value FROM ingestion_watermarks WHERE status = 'gap_retrying'";
const OPEN_HOLDS_SQL = "SELECT count(*)::text AS value FROM anomaly_holds WHERE status = 'open'";
// The budget day is the Asia/Ho_Chi_Minh calendar day, the same window the LLM gateway enforces.
const AI_COST_SQL =
  "SELECT purpose, COALESCE(sum(cost_usd), 0)::text AS value FROM ai_runs " +
  "WHERE created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh') " +
  "GROUP BY purpose";

function field(row: unknown, name: string): unknown {
  return typeof row === "object" && row !== null ? (row as Record<string, unknown>)[name] : undefined;
}

function numberField(row: unknown, name: string): number {
  const raw = field(row, name);
  const value = typeof raw === "string" || typeof raw === "number" ? Number(raw) : Number.NaN;
  if (!Number.isFinite(value)) throw new Error(`metric query returned no numeric ${name}`);
  return value;
}

export function registerDataHealthMetrics(
  registry: Registry,
  db: QueryExecutor,
  onFailure: CollectFailureHandler = () => undefined,
): void {
  const count = (sql: string) => async () => [{ value: numberField((await db.query(sql)).rows[0], "value") }];
  scrapeGauge(
    registry,
    {
      name: METRIC_NAMES.gapsOpen,
      help: "Reporting Hours without a valid Watermark that are being retried",
      collector: "gaps_open",
    },
    count(OPEN_GAPS_SQL),
    onFailure,
  );
  scrapeGauge(
    registry,
    { name: METRIC_NAMES.anomalyHoldsOpen, help: "Anomaly Holds waiting for release", collector: "anomaly_holds_open" },
    count(OPEN_HOLDS_SQL),
    onFailure,
  );
  scrapeGauge(
    registry,
    {
      name: METRIC_NAMES.aiCostDaily,
      help: "AI spend in USD for the current budget day, by purpose",
      labelNames: ["purpose"],
      collector: "ai_cost_daily",
    },
    async () => {
      const spent = new Map<string, number>(AI_PURPOSES.map((purpose) => [purpose, 0]));
      for (const row of (await db.query(AI_COST_SQL)).rows) {
        const purpose = field(row, "purpose");
        if (typeof purpose === "string") spent.set(purpose, numberField(row, "value"));
      }
      return [...spent].map(([purpose, value]) => ({ labels: { purpose }, value }));
    },
    onFailure,
  );
}

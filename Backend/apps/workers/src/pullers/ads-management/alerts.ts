import type { EnrichmentAlerts, SqlExecutor } from "./ports";

export const ENRICHMENT_ALERT_REF = JSON.stringify({ source: "ads-management" });

// data_health_alerts keeps at most one open alert per (kind, ref), so repeated failures collapse into one row.
export const RAISE_ALERT_SQL = `
INSERT INTO data_health_alerts (kind, ref) VALUES ('enrichment_down', $1::jsonb)
ON CONFLICT DO NOTHING`;

export const RESOLVE_ALERT_SQL = `
UPDATE data_health_alerts SET status = 'resolved', resolved_at = now()
WHERE kind = 'enrichment_down' AND ref = $1::jsonb AND status = 'open'`;

export class SqlEnrichmentAlerts implements EnrichmentAlerts {
  constructor(private readonly executor: SqlExecutor) {}

  async raise(): Promise<void> {
    await this.executor.query(RAISE_ALERT_SQL, [ENRICHMENT_ALERT_REF]);
  }

  async resolve(): Promise<void> {
    await this.executor.query(RESOLVE_ALERT_SQL, [ENRICHMENT_ALERT_REF]);
  }
}

export class MemoryEnrichmentAlerts implements EnrichmentAlerts {
  open = false;
  raised = 0;
  resolved = 0;

  raise(): Promise<void> {
    this.raised += 1;
    this.open = true;
    return Promise.resolve();
  }

  resolve(): Promise<void> {
    if (this.open) {
      this.resolved += 1;
    }
    this.open = false;
    return Promise.resolve();
  }
}

#!/usr/bin/env bash
# Clears everything the pipeline ingested or derived (campaigns, creatives, facts, rollups, insights, watermarks,
# queues, dedupe digests) and un-tracks every Ad Account. Settings stay: platforms, apps, credentials, Ad Accounts,
# users and roles, naming conventions, formulas, FX rates, AI and LLM settings, Cost Consumers, login sessions.
# Local development only: refuses any database or Redis that is not on this machine. Stop the workers, data-core and
# api first, or they write rows back while this runs.
set -euo pipefail

BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$BACKEND_DIR/.env}"
get() { grep -E "^$1=" "$ENV_FILE" | head -n1 | cut -d= -f2-; }

DATABASE_URL="$(get DATABASE_URL)"
REDIS_URL="$(get REDIS_URL)"
case "$DATABASE_URL" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "DATABASE_URL is not local, refusing" >&2; exit 1 ;; esac
case "$REDIS_URL" in redis://127.0.0.1:*|redis://localhost:*) ;; *) echo "REDIS_URL is not local, refusing" >&2; exit 1 ;; esac
REDIS_PORT="${REDIS_URL##*:}"; REDIS_PORT="${REDIS_PORT%%/*}"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
UPDATE ad_accounts SET is_tracked = false WHERE is_tracked;
SELECT pg_sleep(3);
BEGIN;
TRUNCATE
  fact_active_ad_revenue, fact_cohort_country_daily, fact_cohort_daily, fact_delivery_country_daily,
  fact_delivery_daily_reach, fact_delivery_hourly, fact_skan_daily, stg_fact_delivery_hourly,
  agg_app_hourly_spend, agg_campaign_daily, agg_creative_daily, rollup_creative_relinks, rollup_watermarks,
  ingestion_watermarks, delivery_value_checks, anomaly_holds, spend_revisions, data_health_alerts, backfill_plans,
  reconciliation_runs, reconcile_requests, hour_sync_requests, event_outbox,
  campaigns, ad_sets, ads, adjust_campaign_map,
  creatives, creative_links, platform_media, creative_attributes, creative_enrichment_staging,
  creative_video_facts, creative_ai_analyses,
  evaluations, label_history, lift_results, recommendations, insights, ai_runs;
COMMIT;
SQL

for pattern in 'bull:*' 'ingest:sha:*' 'ingest.raw*' 'events' 'events:emitted:*' 'cost_export:gen:*' \
  'enrichment:ads-management*' 'lock:*' 'bucket:*'; do
  redis-cli -p "$REDIS_PORT" --scan --pattern "$pattern" --count 2000 | xargs -n 500 redis-cli -p "$REDIS_PORT" unlink > /dev/null
done
echo "Ingested data cleared. Restart workers, data-core and api, then track the Ad Accounts again."

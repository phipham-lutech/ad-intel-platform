-- migrate:up
CREATE TABLE ingestion_watermarks (
  source text NOT NULL CHECK (source ~ '^[a-z][a-z0-9_]*$'),
  platform_code text GENERATED ALWAYS AS (CASE WHEN source <> 'adjust' THEN source END) STORED
    REFERENCES ad_platforms (code),
  ad_account_id uuid REFERENCES ad_accounts (id),
  adjust_app_token text CHECK (adjust_app_token <> ''),
  account_ref text GENERATED ALWAYS AS (coalesce(ad_account_id::text, adjust_app_token)) STORED,
  reporting_date date NOT NULL,
  reporting_hour smallint NOT NULL CHECK (reporting_hour BETWEEN 0 AND 23),
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ok', 'gap_retrying', 'anomaly_hold')),
  payload_sha256 text CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  r2_key text CHECK (r2_key <> ''),
  fx_provisional boolean NOT NULL DEFAULT false,
  hourly_unavailable boolean NOT NULL DEFAULT false,
  last_synced_at timestamptz,
  PRIMARY KEY (source, account_ref, reporting_date, reporting_hour, kind),
  CONSTRAINT ingestion_watermarks_scope_check CHECK (
    (source = 'adjust' AND ad_account_id IS NULL AND adjust_app_token IS NOT NULL
      AND kind IN ('cohort', 'active_ad_revenue', 'skan'))
    OR (source <> 'adjust' AND ad_account_id IS NOT NULL AND adjust_app_token IS NULL
      AND kind IN ('delivery', 'structure'))
  ),
  CONSTRAINT ingestion_watermarks_hourly_unavailable_hour_check CHECK (NOT hourly_unavailable OR reporting_hour = 0)
);

COMMENT ON TABLE ingestion_watermarks IS
  'Sync state of one account for one Reporting Hour and kind; the primary key is the idempotency key of every '
  'ingestion job (spec §17) and payload_sha256 is the SHA-256 dedup record of FR-ING-04. source and kind follow '
  'ingest-raw.v1: an Ad Platform row is keyed by ad_account_id (delivery, structure), an Adjust row by '
  'adjust_app_token (cohort, active_ad_revenue, skan). Daily kinds use reporting_hour 0.';
COMMENT ON COLUMN ingestion_watermarks.source IS 'ingest-raw.v1 source: an ad_platforms code or adjust.';
COMMENT ON COLUMN ingestion_watermarks.platform_code IS 'source for Ad Platform rows, NULL for Adjust rows.';
COMMENT ON COLUMN ingestion_watermarks.account_ref IS
  'Generated key column: ad_account_id as text, or the Adjust app token. Use it in ON CONFLICT, never write it.';
COMMENT ON COLUMN ingestion_watermarks.hourly_unavailable IS
  'Day-level backfill: the day is covered by this single reporting_hour 0 row, hours 1 to 23 are not a Gap.';
COMMENT ON COLUMN ingestion_watermarks.r2_key IS
  'Raw Payload of the last sync. An anomaly_hold batch is re-read from here when it is released.';

CREATE INDEX ingestion_watermarks_ad_account_idx ON ingestion_watermarks (ad_account_id, reporting_date)
  WHERE ad_account_id IS NOT NULL;
CREATE INDEX ingestion_watermarks_reporting_date_idx ON ingestion_watermarks (reporting_date);
CREATE INDEX ingestion_watermarks_not_ok_idx ON ingestion_watermarks (reporting_date, reporting_hour)
  WHERE status <> 'ok';

CREATE TABLE anomaly_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,
  ad_account_id uuid NOT NULL,
  account_ref text GENERATED ALWAYS AS (ad_account_id::text) STORED,
  reporting_date date NOT NULL,
  reporting_hour smallint NOT NULL,
  kind text NOT NULL,
  rule text NOT NULL CHECK (rule <> ''),
  observed numeric(24, 6) NOT NULL,
  baseline numeric(24, 6) NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid,
  CONSTRAINT anomaly_holds_watermark_fkey
    FOREIGN KEY (source, account_ref, reporting_date, reporting_hour, kind)
    REFERENCES ingestion_watermarks (source, account_ref, reporting_date, reporting_hour, kind),
  CONSTRAINT anomaly_holds_resolution_check CHECK ((status = 'open') = (resolved_at IS NULL)),
  CONSTRAINT anomaly_holds_resolver_check CHECK (resolved_by IS NULL OR status = 'released')
);

COMMENT ON TABLE anomaly_holds IS
  'A batch held back by an anomaly rule (FR-ING-08) on an Ad Account watermark. The five watermark columns are the '
  'watermark_ref of the spec. Columns and status match the AnomalyHold schema of the OpenAPI contract (source is its '
  'platform): released with resolved_by is an operator action, released without resolved_by is an automatic release '
  'after a consistent later pull.';
COMMENT ON COLUMN anomaly_holds.rule IS 'Rule code owned by the writer, for example spend_spike or click_drop.';
COMMENT ON COLUMN anomaly_holds.resolved_by IS
  'User id of the operator, NULL for an automatic release. No foreign key: the users table is created by a later '
  'migration.';

CREATE UNIQUE INDEX anomaly_holds_one_open_idx
  ON anomaly_holds (source, ad_account_id, reporting_date, reporting_hour, kind, rule)
  WHERE status = 'open';
CREATE INDEX anomaly_holds_open_idx ON anomaly_holds (created_at) WHERE status = 'open';

CREATE TABLE spend_revisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reporting_date date NOT NULL,
  ad_account_id uuid NOT NULL REFERENCES ad_accounts (id),
  old_spend_usd numeric(24, 6) NOT NULL CHECK (old_spend_usd >= 0),
  new_spend_usd numeric(24, 6) NOT NULL CHECK (new_spend_usd >= 0),
  detected_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT spend_revisions_changed_check CHECK (old_spend_usd <> new_spend_usd)
);

COMMENT ON TABLE spend_revisions IS
  'Append-only log of Spend changes inside the 7 day window. Source of Revision Stability and of Cost Export cache '
  'invalidation.';

CREATE INDEX spend_revisions_date_account_idx ON spend_revisions (reporting_date, ad_account_id);
CREATE INDEX spend_revisions_detected_at_idx ON spend_revisions (detected_at);

CREATE TABLE data_health_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('gap', 'anomaly', 'orphan_campaign', 'untracked_account', 'unmapped_campaign',
                                     'enrichment_down', 'fx_provisional', 'app_mapping_conflict')),
  ref jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(ref) = 'object'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CONSTRAINT data_health_alerts_resolution_check CHECK ((status = 'open') = (resolved_at IS NULL))
);

COMMENT ON TABLE data_health_alerts IS
  'Data Health alerts. kind mirrors DataHealthAlertKind of the OpenAPI contract. At most one open alert per kind and '
  'ref, so detectors can insert with ON CONFLICT DO NOTHING.';

CREATE UNIQUE INDEX data_health_alerts_one_open_idx ON data_health_alerts (kind, ref) WHERE status = 'open';
CREATE INDEX data_health_alerts_list_idx ON data_health_alerts (status, kind, created_at DESC);

-- migrate:down
DROP TABLE data_health_alerts;
DROP TABLE spend_revisions;
DROP TABLE anomaly_holds;
DROP TABLE ingestion_watermarks;

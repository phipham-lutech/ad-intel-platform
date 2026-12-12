-- migrate:up
CREATE TABLE fact_delivery_hourly (
  reporting_date date NOT NULL,
  reporting_hour smallint NOT NULL CHECK (reporting_hour BETWEEN 0 AND 23),
  ad_id uuid NOT NULL REFERENCES ads (id),
  campaign_id uuid NOT NULL REFERENCES campaigns (id),
  app_id uuid REFERENCES apps (id),
  os text CHECK (os IN ('android', 'ios')),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  spend_original numeric(24, 6) NOT NULL CHECK (spend_original >= 0),
  original_currency text NOT NULL CHECK (original_currency ~ '^[A-Z]{3}$'),
  fx_rate_applied numeric(20, 8) NOT NULL CHECK (fx_rate_applied > 0),
  fx_provisional boolean NOT NULL DEFAULT false,
  spend_usd numeric(24, 6) NOT NULL CHECK (spend_usd >= 0),
  hourly_unavailable boolean NOT NULL DEFAULT false,
  impressions bigint NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  link_clicks bigint NOT NULL DEFAULT 0 CHECK (link_clicks >= 0),
  all_clicks bigint NOT NULL DEFAULT 0 CHECK (all_clicks >= 0),
  click_through_installs bigint CHECK (click_through_installs >= 0),
  view_through_installs bigint CHECK (view_through_installs >= 0),
  hook_views bigint CHECK (hook_views >= 0),
  video_plays bigint CHECK (video_plays >= 0),
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reporting_date, reporting_hour, ad_id),
  CONSTRAINT fact_delivery_hourly_hourly_unavailable_hour_check CHECK (NOT hourly_unavailable OR reporting_hour = 0)
) PARTITION BY RANGE (reporting_date);

COMMENT ON TABLE fact_delivery_hourly IS
  'Ad Platform delivery per ad and Reporting Hour (UTC+7). Monthly RANGE partitions on reporting_date, created by '
  'ensure_fact_partitions. A row outside every partition is rejected (SQLSTATE 23514), there is no DEFAULT partition.';
COMMENT ON COLUMN fact_delivery_hourly.fx_rate_applied IS
  'Original Currency units per 1 USD: spend_usd = spend_original / fx_rate_applied.';
COMMENT ON COLUMN fact_delivery_hourly.fx_provisional IS
  'True while spend_usd uses a Provisional FX rate; cleared when the official rate replaces it.';
COMMENT ON COLUMN fact_delivery_hourly.hourly_unavailable IS
  'Backfill day the Ad Platform only returns per day; the day total sits on reporting_hour 0.';
COMMENT ON COLUMN fact_delivery_hourly.click_through_installs IS
  'NULL means the Ad Platform does not report it, never zero.';
COMMENT ON COLUMN fact_delivery_hourly.hook_views IS 'NULL for Google Ads and any payload without video metrics.';

CREATE INDEX fact_delivery_hourly_observed_at_brin ON fact_delivery_hourly USING brin (observed_at);
CREATE INDEX fact_delivery_hourly_cost_export_idx
  ON fact_delivery_hourly (app_id, os, reporting_date, reporting_hour) INCLUDE (spend_usd);
CREATE INDEX fact_delivery_hourly_unmapped_idx
  ON fact_delivery_hourly (campaign_id, reporting_date) WHERE app_id IS NULL;

CREATE TABLE fact_delivery_daily_reach (
  reporting_date date NOT NULL,
  ad_id uuid NOT NULL REFERENCES ads (id),
  reach bigint NOT NULL CHECK (reach >= 0),
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reporting_date, ad_id)
) PARTITION BY RANGE (reporting_date);

COMMENT ON TABLE fact_delivery_daily_reach IS
  'Reach per ad and Reporting Date. Reach cannot be summed across hours or ads.';

-- migrate:down
DROP TABLE fact_delivery_daily_reach;
DROP TABLE fact_delivery_hourly;

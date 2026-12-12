-- migrate:up
CREATE TABLE agg_app_hourly_spend (
  reporting_date date NOT NULL,
  reporting_hour smallint NOT NULL CHECK (reporting_hour BETWEEN 0 AND 23),
  app_id uuid NOT NULL REFERENCES apps (id),
  os text NOT NULL CHECK (os IN ('android', 'ios')),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  spend_usd numeric(24, 6) NOT NULL CHECK (spend_usd >= 0),
  spend_original_by_ccy jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(spend_original_by_ccy) = 'object'),
  fx_provisional boolean NOT NULL DEFAULT false,
  impressions bigint NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  link_clicks bigint NOT NULL DEFAULT 0 CHECK (link_clicks >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reporting_date, reporting_hour, app_id, os, platform_code)
);

COMMENT ON TABLE agg_app_hourly_spend IS
  'Source of Cost Export. One row per Reporting Hour, App, OS and Ad Platform. Campaigns without an App are not rolled '
  'up here (app_id is NOT NULL).';
COMMENT ON COLUMN agg_app_hourly_spend.spend_original_by_ccy IS
  'Spend in Original Currency by ISO code, decimal strings, for example {"VND": "1234567.89"}.';
COMMENT ON COLUMN agg_app_hourly_spend.fx_provisional IS
  'True when any contributing fact row still uses a Provisional FX rate.';

CREATE INDEX agg_app_hourly_spend_cost_export_idx
  ON agg_app_hourly_spend (app_id, os, reporting_date, reporting_hour)
  INCLUDE (platform_code, spend_usd, fx_provisional);

CREATE TABLE agg_campaign_daily (
  reporting_date date NOT NULL,
  campaign_id uuid NOT NULL REFERENCES campaigns (id),
  app_id uuid REFERENCES apps (id),
  os text CHECK (os IN ('android', 'ios')),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  spend_usd numeric(24, 6) NOT NULL CHECK (spend_usd >= 0),
  fx_provisional boolean NOT NULL DEFAULT false,
  impressions bigint NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  link_clicks bigint NOT NULL DEFAULT 0 CHECK (link_clicks >= 0),
  all_clicks bigint NOT NULL DEFAULT 0 CHECK (all_clicks >= 0),
  click_through_installs bigint CHECK (click_through_installs >= 0),
  view_through_installs bigint CHECK (view_through_installs >= 0),
  hook_views bigint CHECK (hook_views >= 0),
  video_plays bigint CHECK (video_plays >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reporting_date, campaign_id)
);

COMMENT ON TABLE agg_campaign_daily IS
  'Delivery totals per Campaign and Reporting Date. Keeps Unmapped Campaigns visible (app_id NULL) so Data Health can '
  'show their Spend.';

CREATE INDEX agg_campaign_daily_campaign_id_idx ON agg_campaign_daily (campaign_id, reporting_date);
CREATE INDEX agg_campaign_daily_app_scope_idx ON agg_campaign_daily (app_id, os, platform_code, reporting_date)
  WHERE app_id IS NOT NULL;

CREATE TABLE agg_creative_daily (
  reporting_date date NOT NULL,
  creative_id uuid NOT NULL REFERENCES creatives (id),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  app_id uuid NOT NULL REFERENCES apps (id),
  os text NOT NULL CHECK (os IN ('android', 'ios')),
  spend_usd numeric(24, 6) NOT NULL CHECK (spend_usd >= 0),
  fx_provisional boolean NOT NULL DEFAULT false,
  impressions bigint NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  link_clicks bigint NOT NULL DEFAULT 0 CHECK (link_clicks >= 0),
  all_clicks bigint NOT NULL DEFAULT 0 CHECK (all_clicks >= 0),
  click_through_installs bigint CHECK (click_through_installs >= 0),
  view_through_installs bigint CHECK (view_through_installs >= 0),
  hook_views bigint CHECK (hook_views >= 0),
  video_plays bigint CHECK (video_plays >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reporting_date, creative_id, platform_code, app_id, os)
);

COMMENT ON TABLE agg_creative_daily IS
  'Delivery totals per Creative, Ad Platform, App, OS and Reporting Date, summed over the Ads linked to the Creative.';

CREATE INDEX agg_creative_daily_creative_id_idx ON agg_creative_daily (creative_id, reporting_date);
CREATE INDEX agg_creative_daily_app_scope_idx ON agg_creative_daily (app_id, os, platform_code, reporting_date);

-- migrate:down
DROP TABLE agg_creative_daily;
DROP TABLE agg_campaign_daily;
DROP TABLE agg_app_hourly_spend;

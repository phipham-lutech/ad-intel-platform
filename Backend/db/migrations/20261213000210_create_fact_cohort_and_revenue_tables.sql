-- migrate:up
CREATE FUNCTION cohort_decimal_map_valid(m jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN jsonb_typeof(m) <> 'object' THEN false
    ELSE NOT EXISTS (
      SELECT 1
      FROM jsonb_each(m) AS e (k, v)
      WHERE e.k NOT IN ('d0', 'd1', 'd3', 'd7', 'd14', 'd30')
        OR jsonb_typeof(e.v) NOT IN ('null', 'string')
        OR (jsonb_typeof(e.v) = 'string' AND (e.v #>> '{}') !~ '^-?[0-9]+(\.[0-9]+)?$')
    )
  END
$$;

COMMENT ON FUNCTION cohort_decimal_map_valid(jsonb) IS
  'Cohort Age map: keys d0 d1 d3 d7 d14 d30, each a decimal string or null (Pending). A missing key is Pending too.';

CREATE TABLE fact_cohort_daily (
  install_date date NOT NULL,
  campaign_id uuid NOT NULL REFERENCES campaigns (id),
  creative_id uuid REFERENCES creatives (id),
  app_id uuid NOT NULL REFERENCES apps (id),
  os text NOT NULL CHECK (os IN ('android', 'ios')),
  is_skan boolean NOT NULL DEFAULT false,
  attributed_installs bigint CHECK (attributed_installs >= 0),
  ad_rev jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (cohort_decimal_map_valid(ad_rev)),
  iap_rev jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (cohort_decimal_map_valid(iap_rev)),
  sub_rev jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (cohort_decimal_map_valid(sub_rev)),
  retention jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (cohort_decimal_map_valid(retention)),
  mmp_clicks bigint CHECK (mmp_clicks >= 0),
  mmp_impressions bigint CHECK (mmp_impressions >= 0),
  finalized boolean NOT NULL DEFAULT false,
  observed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fact_cohort_daily_grain_key UNIQUE NULLS NOT DISTINCT (install_date, campaign_id, creative_id, is_skan)
) PARTITION BY RANGE (install_date);

COMMENT ON TABLE fact_cohort_daily IS
  'Adjust Cohort per install_date and Campaign. Monthly RANGE partitions on install_date, created by '
  'ensure_fact_partitions. A NULL creative_id row holds installs the MMP did not break down by Creative.';
COMMENT ON COLUMN fact_cohort_daily.attributed_installs IS
  'NULL is Pending (MMP data not in yet), 0 is Zero (MMP confirmed none).';
COMMENT ON COLUMN fact_cohort_daily.ad_rev IS
  'Cumulative Ad Revenue per Cohort Age, decimal strings. Same shape for iap_rev, sub_rev and retention.';

CREATE INDEX fact_cohort_daily_open_idx ON fact_cohort_daily (install_date, app_id) WHERE NOT finalized;

CREATE TABLE fact_active_ad_revenue (
  reporting_date date NOT NULL,
  app_id uuid NOT NULL REFERENCES apps (id),
  os text NOT NULL CHECK (os IN ('android', 'ios')),
  campaign_id uuid NOT NULL REFERENCES campaigns (id),
  ad_rev numeric(24, 6) NOT NULL CHECK (ad_rev >= 0),
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reporting_date, campaign_id)
) PARTITION BY RANGE (reporting_date);

COMMENT ON TABLE fact_active_ad_revenue IS
  'Active Date Ad Revenue: Ad Revenue by the day it was earned, not by Cohort.';

CREATE TABLE fact_skan_daily (
  postback_date date NOT NULL,
  campaign_id uuid NOT NULL REFERENCES campaigns (id),
  app_id uuid NOT NULL REFERENCES apps (id),
  installs bigint NOT NULL DEFAULT 0 CHECK (installs >= 0),
  conversion_values jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(conversion_values) = 'object'),
  revenue_estimated numeric(24, 6) CHECK (revenue_estimated >= 0),
  estimated boolean NOT NULL DEFAULT true,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (postback_date, campaign_id)
) PARTITION BY RANGE (postback_date);

COMMENT ON TABLE fact_skan_daily IS
  'iOS SKAN postbacks per postback date and Campaign. Reconciliation and display only, never used for scoring.';

-- migrate:down
DROP TABLE fact_skan_daily;
DROP TABLE fact_active_ad_revenue;
DROP TABLE fact_cohort_daily;
DROP FUNCTION cohort_decimal_map_valid(jsonb);

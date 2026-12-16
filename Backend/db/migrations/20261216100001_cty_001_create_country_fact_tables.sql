-- migrate:up
-- Performance by country lives in its own fact tables (ADR 0002): fact_delivery_hourly and fact_cohort_daily keep their
-- grain, so Spend, Cost Export and Evaluation never see a country row. 'ZZ' (ISO 3166 user-assigned, "unknown region")
-- holds what a source could not place in a country.

CREATE TABLE fact_delivery_country_daily (
  reporting_date date NOT NULL,
  ad_id uuid NOT NULL REFERENCES ads (id),
  campaign_id uuid NOT NULL REFERENCES campaigns (id),
  app_id uuid REFERENCES apps (id),
  os text CHECK (os IN ('android', 'ios')),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  spend_original numeric(24, 6) NOT NULL CHECK (spend_original >= 0),
  original_currency text NOT NULL CHECK (original_currency ~ '^[A-Z]{3}$'),
  fx_rate_applied numeric(20, 8) NOT NULL CHECK (fx_rate_applied > 0),
  fx_provisional boolean NOT NULL DEFAULT false,
  spend_usd numeric(24, 6) NOT NULL CHECK (spend_usd >= 0),
  impressions bigint NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  link_clicks bigint NOT NULL DEFAULT 0 CHECK (link_clicks >= 0),
  all_clicks bigint NOT NULL DEFAULT 0 CHECK (all_clicks >= 0),
  click_through_installs bigint CHECK (click_through_installs >= 0),
  view_through_installs bigint CHECK (view_through_installs >= 0),
  hook_views bigint CHECK (hook_views >= 0),
  account_calendar_day boolean NOT NULL DEFAULT false,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reporting_date, ad_id, country_code)
) PARTITION BY RANGE (reporting_date);

COMMENT ON TABLE fact_delivery_country_daily IS
  'Ad Platform delivery per ad, day and country. Meta cannot break the hour down by country, so this is a daily pull of '
  'its own. Monthly RANGE partitions on reporting_date, created by ensure_fact_partitions.';
COMMENT ON COLUMN fact_delivery_country_daily.country_code IS
  'ISO 3166-1 alpha-2 as the Ad Platform reported it, upper case; ZZ when it reported no usable country.';
COMMENT ON COLUMN fact_delivery_country_daily.fx_rate_applied IS
  'Original Currency units per 1 USD: spend_usd = spend_original / fx_rate_applied.';
COMMENT ON COLUMN fact_delivery_country_daily.account_calendar_day IS
  'True when the Ad Account is not on UTC+7 that day: reporting_date is then the Ad Account''s own calendar day and '
  'does not line up with the UTC+7 Reporting Date of fact_delivery_hourly.';
COMMENT ON COLUMN fact_delivery_country_daily.click_through_installs IS
  'NULL means the Ad Platform does not report it, never zero.';

CREATE INDEX fact_delivery_country_daily_campaign_idx ON fact_delivery_country_daily (campaign_id, reporting_date);
CREATE INDEX fact_delivery_country_daily_app_idx
  ON fact_delivery_country_daily (app_id, reporting_date, country_code) INCLUDE (spend_usd);

CREATE TABLE fact_cohort_country_daily (
  install_date date NOT NULL,
  campaign_id uuid NOT NULL REFERENCES campaigns (id),
  app_id uuid NOT NULL REFERENCES apps (id),
  os text NOT NULL CHECK (os IN ('android', 'ios')),
  country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  attributed_installs bigint CHECK (attributed_installs >= 0),
  ad_rev jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (cohort_decimal_map_valid(ad_rev)),
  iap_rev jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (cohort_decimal_map_valid(iap_rev)),
  sub_rev jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (cohort_decimal_map_valid(sub_rev)),
  finalized boolean NOT NULL DEFAULT false,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (install_date, campaign_id, country_code)
) PARTITION BY RANGE (install_date);

COMMENT ON TABLE fact_cohort_country_daily IS
  'Adjust Cohort per install_date, Campaign and country, without the Creative breakdown. Same Pending/Zero rules and '
  'revenue maps as fact_cohort_daily. Monthly RANGE partitions on install_date, created by ensure_fact_partitions.';
COMMENT ON COLUMN fact_cohort_country_daily.country_code IS
  'Adjust country_code, ISO 3166-1 alpha-2 upper case; ZZ when Adjust could not tell the country.';
COMMENT ON COLUMN fact_cohort_country_daily.attributed_installs IS
  'NULL is Pending (MMP data not in yet), 0 is Zero (MMP confirmed none).';

CREATE INDEX fact_cohort_country_daily_campaign_idx ON fact_cohort_country_daily (campaign_id, install_date);
CREATE INDEX fact_cohort_country_daily_app_idx ON fact_cohort_country_daily (app_id, install_date, country_code);

CREATE OR REPLACE FUNCTION ensure_fact_partitions(from_date date, to_date date) RETURNS integer
LANGUAGE plpgsql
SET lock_timeout = '10s'
AS $$
DECLARE
  parent text;
  month_start date;
  part text;
  created integer := 0;
BEGIN
  IF from_date IS NULL OR to_date IS NULL OR from_date > to_date THEN
    RAISE EXCEPTION 'ensure_fact_partitions: invalid range % .. %', from_date, to_date USING ERRCODE = '22023';
  END IF;
  IF from_date < DATE '2020-01-01' OR to_date >= DATE '2100-01-01' THEN
    RAISE EXCEPTION 'ensure_fact_partitions: % .. % is outside 2020-01-01 .. 2099-12-31', from_date, to_date
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('ensure_fact_partitions'));

  FOREACH parent IN ARRAY ARRAY['fact_delivery_hourly', 'fact_delivery_daily_reach', 'fact_cohort_daily',
                                'fact_active_ad_revenue', 'fact_skan_daily', 'fact_delivery_country_daily',
                                'fact_cohort_country_daily']
  LOOP
    month_start := date_trunc('month', from_date)::date;
    WHILE month_start <= to_date LOOP
      part := format('%s_p%s', parent, to_char(month_start, 'YYYYMM'));
      IF to_regclass(format('public.%I', part)) IS NULL THEN
        EXECUTE format('CREATE TABLE public.%I PARTITION OF public.%I FOR VALUES FROM (%L) TO (%L)',
                       part, parent, month_start, (month_start + interval '1 month')::date);
        created := created + 1;
      END IF;
      month_start := (month_start + interval '1 month')::date;
    END LOOP;
  END LOOP;
  RETURN created;
END;
$$;

-- The same window as the partition migration: three months back cover the 90 day backfill, two ahead the schedule.
SELECT ensure_fact_partitions(
  (date_trunc('month', (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) - interval '3 months')::date,
  (date_trunc('month', (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) + interval '2 months')::date);

-- migrate:down
CREATE OR REPLACE FUNCTION ensure_fact_partitions(from_date date, to_date date) RETURNS integer
LANGUAGE plpgsql
SET lock_timeout = '10s'
AS $$
DECLARE
  parent text;
  month_start date;
  part text;
  created integer := 0;
BEGIN
  IF from_date IS NULL OR to_date IS NULL OR from_date > to_date THEN
    RAISE EXCEPTION 'ensure_fact_partitions: invalid range % .. %', from_date, to_date USING ERRCODE = '22023';
  END IF;
  IF from_date < DATE '2020-01-01' OR to_date >= DATE '2100-01-01' THEN
    RAISE EXCEPTION 'ensure_fact_partitions: % .. % is outside 2020-01-01 .. 2099-12-31', from_date, to_date
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('ensure_fact_partitions'));

  FOREACH parent IN ARRAY ARRAY['fact_delivery_hourly', 'fact_delivery_daily_reach', 'fact_cohort_daily',
                                'fact_active_ad_revenue', 'fact_skan_daily']
  LOOP
    month_start := date_trunc('month', from_date)::date;
    WHILE month_start <= to_date LOOP
      part := format('%s_p%s', parent, to_char(month_start, 'YYYYMM'));
      IF to_regclass(format('public.%I', part)) IS NULL THEN
        EXECUTE format('CREATE TABLE public.%I PARTITION OF public.%I FOR VALUES FROM (%L) TO (%L)',
                       part, parent, month_start, (month_start + interval '1 month')::date);
        created := created + 1;
      END IF;
      month_start := (month_start + interval '1 month')::date;
    END LOOP;
  END LOOP;
  RETURN created;
END;
$$;

DROP TABLE fact_cohort_country_daily;
DROP TABLE fact_delivery_country_daily;

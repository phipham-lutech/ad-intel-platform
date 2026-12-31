-- Fact, rollup, FX, watermark and partition schema checks. Runs inside one transaction that is rolled back at the
-- end. Every failed check raises an exception, which aborts psql (ON_ERROR_STOP).
BEGIN;

CREATE FUNCTION pg_temp.expect_error(sql text, expected_state text, label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  actual_state text;
  succeeded boolean := false;
BEGIN
  BEGIN
    EXECUTE sql;
    succeeded := true;
  EXCEPTION
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS actual_state = RETURNED_SQLSTATE;
      IF actual_state <> expected_state THEN
        RAISE EXCEPTION 'FAIL %: got SQLSTATE % (%), expected %', label, actual_state, SQLERRM, expected_state;
      END IF;
  END;
  IF succeeded THEN
    RAISE EXCEPTION 'FAIL %: statement succeeded, expected SQLSTATE %', label, expected_state;
  END IF;
END;
$$;

CREATE FUNCTION pg_temp.expect_ok(sql text, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
EXCEPTION
  WHEN OTHERS THEN
    RAISE EXCEPTION 'FAIL %: %', label, SQLERRM;
END;
$$;

CREATE FUNCTION pg_temp.expect_equal(actual anyelement, expected anyelement, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'FAIL %: got %, expected %', label, actual, expected;
  END IF;
END;
$$;

-- All tables exist, the five fact tables are range partitioned
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(t, ', ') INTO missing
  FROM unnest(ARRAY['fact_delivery_hourly', 'fact_delivery_daily_reach', 'fact_cohort_daily',
                    'fact_active_ad_revenue', 'fact_skan_daily', 'fact_delivery_country_daily',
                    'fact_cohort_country_daily', 'agg_app_hourly_spend', 'agg_campaign_daily',
                    'agg_creative_daily', 'fx_daily_rates', 'ingestion_watermarks', 'anomaly_holds',
                    'spend_revisions', 'data_health_alerts']) AS t
  WHERE to_regclass('public.' || t) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL tables: missing %', missing;
  END IF;
  SELECT string_agg(c.relname, ', ') INTO missing
  FROM unnest(ARRAY['fact_delivery_hourly', 'fact_delivery_daily_reach', 'fact_cohort_daily',
                    'fact_active_ad_revenue', 'fact_skan_daily', 'fact_delivery_country_daily',
                    'fact_cohort_country_daily']) AS t
  JOIN pg_class c ON c.oid = to_regclass('public.' || t)
  LEFT JOIN pg_partitioned_table pt ON pt.partrelid = c.oid AND pt.partstrat = 'r' AND pt.partnatts = 1
  WHERE pt.partrelid IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL partitioning: not RANGE partitioned on one column: %', missing;
  END IF;
END $$;

-- Partition keys follow the spec: reporting_date, install_date, postback_date
DO $$
DECLARE
  actual text;
BEGIN
  SELECT string_agg(c.relname || '.' || a.attname, ', ' ORDER BY c.relname) INTO actual
  FROM pg_partitioned_table pt
  JOIN pg_class c ON c.oid = pt.partrelid
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = pt.partattrs[0]
  WHERE c.relnamespace = 'public'::regnamespace;
  PERFORM pg_temp.expect_equal(
    actual,
    'fact_active_ad_revenue.reporting_date, fact_cohort_country_daily.install_date, fact_cohort_daily.install_date, '
      || 'fact_delivery_country_daily.reporting_date, fact_delivery_daily_reach.reporting_date, '
      || 'fact_delivery_hourly.reporting_date, fact_skan_daily.postback_date',
    'partition keys');
END $$;

-- No money or ratio column uses a floating point or money type
DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(table_name || '.' || column_name || ' ' || data_type, ', ') INTO offenders
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name IN ('fact_delivery_hourly', 'fact_delivery_daily_reach', 'fact_cohort_daily',
                       'fact_active_ad_revenue', 'fact_skan_daily', 'fact_delivery_country_daily',
                       'fact_cohort_country_daily', 'agg_app_hourly_spend', 'agg_campaign_daily',
                       'agg_creative_daily', 'fx_daily_rates', 'spend_revisions', 'anomaly_holds')
    AND data_type IN ('real', 'double precision', 'money');
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL money columns must be NUMERIC: %', offenders;
  END IF;
  SELECT string_agg(t || '.' || c, ', ') INTO offenders
  FROM (VALUES ('fact_delivery_hourly', 'spend_original'), ('fact_delivery_hourly', 'spend_usd'),
               ('fact_delivery_hourly', 'fx_rate_applied'), ('fact_delivery_country_daily', 'spend_original'),
               ('fact_delivery_country_daily', 'spend_usd'), ('fact_delivery_country_daily', 'fx_rate_applied'),
               ('fact_active_ad_revenue', 'ad_rev'),
               ('fact_skan_daily', 'revenue_estimated'), ('agg_app_hourly_spend', 'spend_usd'),
               ('agg_campaign_daily', 'spend_usd'), ('agg_creative_daily', 'spend_usd'), ('fx_daily_rates', 'rate'),
               ('spend_revisions', 'old_spend_usd'), ('spend_revisions', 'new_spend_usd')) AS v (t, c)
  WHERE NOT EXISTS (
    SELECT 1 FROM information_schema.columns i
    WHERE i.table_schema = 'public' AND i.table_name = v.t AND i.column_name = v.c AND i.data_type = 'numeric');
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL money columns missing or not NUMERIC: %', offenders;
  END IF;
END $$;

-- The migration pre-creates the current month and the next two months for every fact table
DO $$
DECLARE
  this_month date := date_trunc('month', now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  missing text;
BEGIN
  SELECT string_agg(p || '_p' || to_char(m, 'YYYYMM'), ', ') INTO missing
  FROM unnest(ARRAY['fact_delivery_hourly', 'fact_delivery_daily_reach', 'fact_cohort_daily',
                    'fact_active_ad_revenue', 'fact_skan_daily', 'fact_delivery_country_daily',
                    'fact_cohort_country_daily']) AS p
  CROSS JOIN generate_series(this_month, (this_month + interval '2 months')::date, interval '1 month') AS m
  WHERE to_regclass('public.' || p || '_p' || to_char(m, 'YYYYMM')) IS NULL;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL initial partitions: missing %', missing;
  END IF;
END $$;

-- Out-of-range policy is REJECT: no DEFAULT partition on any fact table
DO $$
DECLARE
  defaults text;
BEGIN
  SELECT string_agg(i.inhrelid::regclass::text, ', ') INTO defaults
  FROM pg_inherits i
  JOIN pg_class c ON c.oid = i.inhrelid
  WHERE pg_get_expr(c.relpartbound, c.oid) = 'DEFAULT';
  IF defaults IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL default partition must not exist (policy is reject): %', defaults;
  END IF;
END $$;

-- ensure_fact_partitions: creates one partition per table and month, idempotent, correct bounds
SELECT pg_temp.expect_equal(ensure_fact_partitions(date '2030-01-15', date '2030-03-02'), 21, 'ensure creates 7 x 3');
SELECT pg_temp.expect_equal(ensure_fact_partitions(date '2030-01-01', date '2030-03-31'), 0, 'ensure is idempotent');
SELECT pg_temp.expect_equal(ensure_fact_partitions(date '2030-02-10', date '2030-02-10'), 0, 'ensure single day');
SELECT pg_temp.expect_equal(
  (SELECT pg_get_expr(c.relpartbound, c.oid) FROM pg_class c WHERE c.oid = 'fact_delivery_hourly_p203002'::regclass),
  $b$FOR VALUES FROM ('2030-02-01') TO ('2030-03-01')$b$,
  'partition bounds Feb');
SELECT pg_temp.expect_equal(
  (SELECT pg_get_expr(c.relpartbound, c.oid) FROM pg_class c WHERE c.oid = 'fact_cohort_daily_p203003'::regclass),
  $b$FOR VALUES FROM ('2030-03-01') TO ('2030-04-01')$b$,
  'partition bounds Mar');
SELECT pg_temp.expect_equal(ensure_fact_partitions(date '2030-12-20', date '2031-01-05'), 14, 'ensure crosses a year');
SELECT pg_temp.expect_equal(
  (SELECT pg_get_expr(c.relpartbound, c.oid) FROM pg_class c WHERE c.oid = 'fact_skan_daily_p203012'::regclass),
  $b$FOR VALUES FROM ('2030-12-01') TO ('2031-01-01')$b$,
  'partition bounds Dec');
SELECT pg_temp.expect_equal(
  (SELECT proconfig::text FROM pg_proc WHERE proname = 'ensure_fact_partitions'), '{lock_timeout=10s}',
  'ensure_fact_partitions gives up on a lock after 10 s instead of queueing writers');
SELECT pg_temp.expect_error($q$SELECT ensure_fact_partitions(date '2030-03-01', date '2030-02-01')$q$, '22023',
  'ensure rejects reversed range');
SELECT pg_temp.expect_error($q$SELECT ensure_fact_partitions(NULL, date '2030-02-01')$q$, '22023',
  'ensure rejects NULL');
SELECT pg_temp.expect_error($q$SELECT ensure_fact_partitions(date '1900-01-01', date '2030-02-01')$q$, '22023',
  'ensure rejects absurd span');
SELECT pg_temp.expect_equal(ensure_fact_partitions_ahead(2), 0, 'ahead(2) already satisfied by the migration');
SELECT pg_temp.expect_error($q$SELECT ensure_fact_partitions_ahead(-1)$q$, '22023', 'ahead rejects negative');
SELECT pg_temp.expect_equal(
  (SELECT count(*)::int FROM pg_inherits WHERE inhparent = 'fact_delivery_hourly'::regclass AND inhrelid IN (
     SELECT oid FROM pg_class WHERE relname = 'fact_delivery_hourly_p' || to_char(
       date_trunc('month', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') + interval '2 months', 'YYYYMM'))),
  1, 'ahead(2) partition for month + 2 is attached');

-- Partitions created through the function carry the parent indexes (attached, not duplicated) and the foreign keys
DO $$
DECLARE
  bad text;
BEGIN
  SELECT string_agg(p.relname, ', ') INTO bad
  FROM pg_inherits i
  JOIN pg_class p ON p.oid = i.inhrelid
  JOIN pg_class parent ON parent.oid = i.inhparent
  WHERE parent.relnamespace = 'public'::regnamespace AND parent.relname LIKE 'fact\_%'
    AND (SELECT count(*) FROM pg_index x WHERE x.indrelid = p.oid)
        <> (SELECT count(*) FROM pg_index x WHERE x.indrelid = parent.oid)
    ;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL partition index count differs from parent: %', bad;
  END IF;
  SELECT string_agg(p.relname, ', ') INTO bad
  FROM pg_inherits i
  JOIN pg_class p ON p.oid = i.inhrelid
  JOIN pg_class parent ON parent.oid = i.inhparent
  WHERE parent.relnamespace = 'public'::regnamespace AND parent.relname LIKE 'fact\_%'
    AND (SELECT count(*) FROM pg_constraint k WHERE k.conrelid = p.oid AND k.contype = 'f' AND k.conparentid <> 0)
        <> (SELECT count(*) FROM pg_constraint k WHERE k.conrelid = parent.oid AND k.contype = 'f');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL partition foreign keys not cloned from parent: %', bad;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_index x WHERE x.indrelid = 'fact_delivery_hourly_p203002'::regclass AND x.indisprimary
  ) THEN
    RAISE EXCEPTION 'FAIL partition has no primary key';
  END IF;
END $$;

-- Section 9.2 indexes exist on the parents with the exact shape
DO $$
DECLARE
  defs text;
BEGIN
  SELECT string_agg(indexdef, E'\n') INTO defs FROM pg_indexes WHERE schemaname = 'public'
    AND tablename = 'fact_delivery_hourly';
  IF defs NOT LIKE '%USING brin (observed_at)%' THEN
    RAISE EXCEPTION 'FAIL fact_delivery_hourly: BRIN index on observed_at missing: %', defs;
  END IF;
  IF defs NOT LIKE '%USING btree (app_id, os, reporting_date, reporting_hour) INCLUDE (spend_usd)%' THEN
    RAISE EXCEPTION 'FAIL fact_delivery_hourly: covering index missing: %', defs;
  END IF;
  IF defs NOT LIKE '%USING btree (campaign_id, reporting_date) WHERE (app_id IS NULL)%' THEN
    RAISE EXCEPTION 'FAIL fact_delivery_hourly: partial index for Unmapped Campaign rows missing: %', defs;
  END IF;
  IF defs NOT LIKE '%USING btree (ad_id, reporting_date)%' THEN
    RAISE EXCEPTION 'FAIL fact_delivery_hourly: index for the facts of one ad missing: %', defs;
  END IF;
  SELECT string_agg(indexdef, E'\n') INTO defs FROM pg_indexes WHERE schemaname = 'public'
    AND tablename = 'fact_cohort_daily';
  IF defs NOT LIKE '%USING btree (install_date, app_id) WHERE (NOT finalized)%' THEN
    RAISE EXCEPTION 'FAIL fact_cohort_daily: partial index WHERE NOT finalized missing: %', defs;
  END IF;
  SELECT string_agg(indexdef, E'\n') INTO defs FROM pg_indexes WHERE schemaname = 'public'
    AND tablename = 'agg_app_hourly_spend';
  IF defs NOT LIKE
    '%USING btree (app_id, os, reporting_date, reporting_hour) INCLUDE (platform_code, spend_usd, fx_provisional)%'
  THEN
    RAISE EXCEPTION 'FAIL agg_app_hourly_spend: Cost Export covering index missing: %', defs;
  END IF;
END $$;

-- Catalog fixtures: one ad on a mapped campaign, one on an unmapped campaign
INSERT INTO apps (id, store_id, os, name, monetization)
VALUES ('00000000-0000-0000-0000-0000000000a0', 'com.fact.game', 'android', 'Fact Game', 'hybrid'),
       ('00000000-0000-0000-0000-0000000000a1', 'com.fact.game', 'ios', 'Fact Game', 'iap');
INSERT INTO ad_accounts (id, platform_code, external_id, name, currency, timezone)
VALUES ('00000000-0000-0000-0000-0000000000c0', 'meta', 'act_fact', 'Fact Acct', 'VND', 'Asia/Ho_Chi_Minh');
INSERT INTO campaigns (id, platform_code, ad_account_id, external_id, app_id, name, status)
VALUES ('00000000-0000-0000-0000-0000000000d0', 'meta', '00000000-0000-0000-0000-0000000000c0', 'cmp_mapped',
        '00000000-0000-0000-0000-0000000000a0', 'Mapped', 'ACTIVE'),
       ('00000000-0000-0000-0000-0000000000d1', 'meta', '00000000-0000-0000-0000-0000000000c0', 'cmp_unmapped',
        NULL, 'Unmapped', 'ACTIVE');
INSERT INTO ads (id, campaign_id, external_id, name, status)
VALUES ('00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'ad_mapped', 'Ad', 'ACTIVE'),
       ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000d1', 'ad_unmapped', 'Ad', 'ACTIVE');
INSERT INTO creatives (id, display_name) VALUES ('00000000-0000-0000-0000-0000000000f0', 'Creative');

SELECT ensure_fact_partitions(date '2026-11-01', date '2027-01-31');

-- fact_delivery_hourly: rows route to the monthly partition
INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, platform_code,
  spend_original, original_currency, fx_rate_applied, spend_usd, impressions, link_clicks, all_clicks)
VALUES ('2026-12-05', 3, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0',
        '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 1234567.891234, 'VND', 25420.00000000,
        48.568419, 1000, 40, 55);
SELECT pg_temp.expect_equal(
  (SELECT tableoid::regclass::text FROM fact_delivery_hourly WHERE reporting_date = '2026-12-05'),
  'fact_delivery_hourly_p202612', 'row routed to its month');
SELECT pg_temp.expect_equal(
  (SELECT spend_original::text FROM fact_delivery_hourly WHERE reporting_date = '2026-12-05'),
  '1234567.891234', 'NUMERIC keeps exact decimals');
SELECT pg_temp.expect_equal(
  (SELECT (fx_provisional, hourly_unavailable)::text FROM fact_delivery_hourly WHERE reporting_date = '2026-12-05'),
  '(f,f)', 'fx_provisional and hourly_unavailable default to false');
SELECT pg_temp.expect_equal(
  (SELECT (click_through_installs IS NULL AND view_through_installs IS NULL AND hook_views IS NULL
           AND video_plays IS NULL) FROM fact_delivery_hourly WHERE reporting_date = '2026-12-05'),
  true, 'platform specific metrics default to NULL (not reported)');

-- Out-of-range rows are rejected on every fact table (policy: reject, no default partition)
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2019-01-01', 0, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'meta',
             1, 'USD', 1, 1)$q$,
  '23514', 'fact_delivery_hourly rejects a date before any partition');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2040-01-01', 0, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'meta',
             1, 'USD', 1, 1)$q$,
  '23514', 'fact_delivery_hourly rejects a date after the last partition');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_daily_reach (reporting_date, ad_id, reach)
     VALUES ('2019-01-01', '00000000-0000-0000-0000-0000000000e0', 1)$q$,
  '23514', 'fact_delivery_daily_reach rejects out-of-range');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os)
     VALUES ('2019-01-01', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android')$q$,
  '23514', 'fact_cohort_daily rejects out-of-range');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_active_ad_revenue (reporting_date, campaign_id, app_id, os, ad_rev)
     VALUES ('2019-01-01', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android', 1)$q$,
  '23514', 'fact_active_ad_revenue rejects out-of-range');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_skan_daily (postback_date, campaign_id, app_id)
     VALUES ('2019-01-01', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a1')$q$,
  '23514', 'fact_skan_daily rejects out-of-range');

-- Country facts: their own grain, ISO 3166 alpha-2 upper case with ZZ for an unknown country, rows route by month
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_delivery_country_daily (reporting_date, ad_id, campaign_id, app_id, os, platform_code,
       country_code, spend_original, original_currency, fx_rate_applied, spend_usd, impressions)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0',
             '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'US', 254200, 'VND', 25420, 10, 900),
            ('2026-12-05', '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0',
             '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 'ZZ', 0, 'VND', 25420, 0, 3)$q$,
  'delivery by country: one row per ad, day and country');
SELECT pg_temp.expect_equal(
  (SELECT tableoid::regclass::text FROM fact_delivery_country_daily WHERE country_code = 'US'),
  'fact_delivery_country_daily_p202612', 'country delivery row routed to its month');
SELECT pg_temp.expect_equal(
  (SELECT (account_calendar_day, click_through_installs IS NULL)::text FROM fact_delivery_country_daily
    WHERE country_code = 'US'),
  '(f,t)', 'account_calendar_day defaults to false, unreported installs stay NULL');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_country_daily (reporting_date, ad_id, campaign_id, platform_code, country_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'meta',
             'US', 1, 'USD', 1, 1)$q$,
  '23505', 'fact_delivery_country_daily primary key (reporting_date, ad_id, country_code)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_country_daily (reporting_date, ad_id, campaign_id, platform_code, country_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'meta',
             'us', 1, 'USD', 1, 1)$q$,
  '23514', 'country code is upper case alpha-2');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_country_daily (reporting_date, ad_id, campaign_id, platform_code, country_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2019-01-01', '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'meta',
             'US', 1, 'USD', 1, 1)$q$,
  '23514', 'fact_delivery_country_daily rejects out-of-range');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_cohort_country_daily (install_date, campaign_id, app_id, os, country_code, attributed_installs,
       ad_rev)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0', 'android',
             'VN', 12, '{"d0": "1.5", "d1": null}'),
            ('2026-12-05', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0', 'android',
             'ZZ', NULL, '{}')$q$,
  'cohort by country: Pending installs stay NULL');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_country_daily (install_date, campaign_id, app_id, os, country_code)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0', 'android',
             'VN')$q$,
  '23505', 'fact_cohort_country_daily primary key (install_date, campaign_id, country_code)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_country_daily (install_date, campaign_id, app_id, os, country_code, sub_rev)
     VALUES ('2026-12-06', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0', 'android',
             'VN', '{"d2": "1"}')$q$,
  '23514', 'country cohort revenue maps use the Cohort Age keys');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_country_daily (install_date, campaign_id, app_id, os, country_code)
     VALUES ('2019-01-01', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0', 'android',
             'VN')$q$,
  '23514', 'fact_cohort_country_daily rejects out-of-range');

-- fact_delivery_hourly constraints
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2026-12-05', 3, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0',
             '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 1, 'USD', 1, 1)$q$,
  '23505', 'fact_delivery_hourly primary key (reporting_date, reporting_hour, ad_id)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2026-12-05', 24, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'meta',
             1, 'USD', 1, 1)$q$,
  '23514', 'fact_delivery_hourly hour range');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2026-12-05', 4, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'meta',
             -1, 'USD', 1, 1)$q$,
  '23514', 'fact_delivery_hourly negative spend');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2026-12-05', 4, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'meta',
             1, 'usd', 1, 1)$q$,
  '23514', 'fact_delivery_hourly currency code format');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2026-12-05', 4, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'meta',
             1, 'USD', 0, 1)$q$,
  '23514', 'fact_delivery_hourly fx rate must be positive (spend_usd divides by it)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2026-12-05', 4, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0',
             '00000000-0000-0000-0000-0000000000a0', 'windows', 'meta', 1, 'USD', 1, 1)$q$,
  '23514', 'fact_delivery_hourly os domain');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd, hourly_unavailable)
     VALUES ('2026-12-05', 9, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'meta',
             1, 'USD', 1, 1, true)$q$,
  '23514', 'hourly_unavailable rows must sit on reporting_hour 0');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd, hourly_unavailable, fx_provisional)
     VALUES ('2026-12-05', 0, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'meta',
             1, 'USD', 1, 1, true, true)$q$,
  'hourly_unavailable day row on hour 0 with provisional fx');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2026-12-05', 5, gen_random_uuid(), '00000000-0000-0000-0000-0000000000d0', 'meta', 1, 'USD', 1, 1)$q$,
  '23503', 'fact_delivery_hourly ad foreign key');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2026-12-05', 5, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0', 'nope',
             1, 'USD', 1, 1)$q$,
  '23503', 'fact_delivery_hourly platform foreign key');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, platform_code,
       spend_original, original_currency, fx_rate_applied, spend_usd)
     VALUES ('2026-12-05', 6, '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000d1', NULL,
             NULL, 'meta', 5, 'USD', 1, 5)$q$,
  'unmapped campaign spend is stored with app_id NULL');

-- Upsert shape used by the writer: conditional update leaves identical rows untouched
DO $$
DECLARE
  changed integer;
  upsert text := $u$
    INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, platform_code,
      spend_original, original_currency, fx_rate_applied, spend_usd, impressions, link_clicks, all_clicks)
    VALUES ('2026-12-05', 3, '00000000-0000-0000-0000-0000000000e0', '00000000-0000-0000-0000-0000000000d0',
            '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 1234567.891234, 'VND', 25420.00000000,
            48.568419, %s, 40, 55)
    ON CONFLICT (reporting_date, reporting_hour, ad_id) DO UPDATE
      SET spend_usd = EXCLUDED.spend_usd, impressions = EXCLUDED.impressions
      WHERE (fact_delivery_hourly.spend_usd, fact_delivery_hourly.impressions)
            IS DISTINCT FROM (EXCLUDED.spend_usd, EXCLUDED.impressions)$u$;
BEGIN
  EXECUTE format(upsert, 1000);
  GET DIAGNOSTICS changed = ROW_COUNT;
  PERFORM pg_temp.expect_equal(changed, 0, 'identical payload updates 0 rows');
  EXECUTE format(upsert, 2000);
  GET DIAGNOSTICS changed = ROW_COUNT;
  PERFORM pg_temp.expect_equal(changed, 1, 'changed payload updates 1 row');
END $$;

-- fact_delivery_daily_reach
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_delivery_daily_reach (reporting_date, ad_id, reach)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000e0', 900)$q$,
  'reach insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_delivery_daily_reach (reporting_date, ad_id, reach)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000e0', 901)$q$,
  '23505', 'reach primary key (reporting_date, ad_id)');

-- fact_cohort_daily: NULLS NOT DISTINCT grain, Pending vs Zero, JSONB cohort maps
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, creative_id, app_id, os, attributed_installs, ad_rev,
       iap_rev, sub_rev, retention, mmp_clicks, mmp_impressions)
     VALUES ('2026-12-01', '00000000-0000-0000-0000-0000000000d0', NULL, '00000000-0000-0000-0000-0000000000a0',
             'android', NULL, '{"d0": "1.250000", "d7": "10"}', '{}', '{}', '{"d1": "40"}', 10, 100)$q$,
  'cohort row with Pending installs');
SELECT pg_temp.expect_equal(
  (SELECT attributed_installs IS NULL FROM fact_cohort_daily WHERE install_date = '2026-12-01'),
  true, 'NULL attributed_installs stays Pending');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, creative_id, app_id, os)
     VALUES ('2026-12-01', '00000000-0000-0000-0000-0000000000d0', NULL, '00000000-0000-0000-0000-0000000000a0',
             'android')$q$,
  '23505', 'cohort grain is unique even when creative_id is NULL');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, creative_id, app_id, os, attributed_installs)
     VALUES ('2026-12-01', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000f0',
             '00000000-0000-0000-0000-0000000000a0', 'android', 0)$q$,
  'cohort row per creative alongside the campaign row, Zero installs');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, creative_id, app_id, os, is_skan)
     VALUES ('2026-12-01', '00000000-0000-0000-0000-0000000000d0', NULL, '00000000-0000-0000-0000-0000000000a0',
             'android', true)$q$,
  'is_skan is part of the grain');
DO $$
DECLARE
  changed integer;
BEGIN
  INSERT INTO fact_cohort_daily (install_date, campaign_id, creative_id, app_id, os, is_skan, attributed_installs)
  VALUES ('2026-12-01', '00000000-0000-0000-0000-0000000000d0', NULL, '00000000-0000-0000-0000-0000000000a0',
          'android', false, 7)
  ON CONFLICT (install_date, campaign_id, creative_id, is_skan) DO UPDATE
    SET attributed_installs = EXCLUDED.attributed_installs
    WHERE fact_cohort_daily.attributed_installs IS DISTINCT FROM EXCLUDED.attributed_installs;
  GET DIAGNOSTICS changed = ROW_COUNT;
  PERFORM pg_temp.expect_equal(changed, 1, 'ON CONFLICT upsert resolves the NULL creative grain');
  PERFORM pg_temp.expect_equal(
    (SELECT count(*)::int FROM fact_cohort_daily WHERE install_date = '2026-12-01' AND creative_id IS NULL
       AND NOT is_skan),
    1, 'still one campaign-level row');
END $$;
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os, ad_rev)
     VALUES ('2026-12-02', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android', '[]')$q$,
  '23514', 'cohort map must be an object');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os, ad_rev)
     VALUES ('2026-12-02', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android', '{"d2": "1"}')$q$,
  '23514', 'cohort map keys are limited to d0 d1 d3 d7 d14 d30');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os, iap_rev)
     VALUES ('2026-12-02', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android', '{"d0": 1.5}')$q$,
  '23514', 'cohort map values are decimal strings, not JSON numbers');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os, sub_rev)
     VALUES ('2026-12-02', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android', '{"d0": "abc"}')$q$,
  '23514', 'cohort map values must look like decimals');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os, retention)
     VALUES ('2026-12-02', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android', '{"d0": null, "d1": "40"}')$q$,
  'cohort map accepts JSON null as Pending');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os, retention)
     VALUES ('2026-12-02', '00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a0',
             'android', '{"d0": true}')$q$,
  '23514', 'cohort map values are strings or null');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os, ad_rev, iap_rev, sub_rev, retention,
       finalized)
     VALUES ('2026-12-03', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android', '{"d0": "0", "d1": "1.5", "d3": "2", "d7": "3.25", "d14": "4", "d30": "5"}', '{}', '{}',
             '{"d0": "100", "d1": "40"}', true)$q$,
  'cohort row with every Cohort Age key, finalized');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os, attributed_installs)
     VALUES ('2026-12-04', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android', -1)$q$,
  '23514', 'cohort attributed_installs cannot be negative');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os)
     VALUES ('2026-12-04', gen_random_uuid(), '00000000-0000-0000-0000-0000000000a0', 'android')$q$,
  '23503', 'cohort campaign foreign key');

-- fact_active_ad_revenue and fact_skan_daily
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_active_ad_revenue (reporting_date, campaign_id, app_id, os, ad_rev)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android', 12.345678)$q$,
  'active ad revenue insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_active_ad_revenue (reporting_date, campaign_id, app_id, os, ad_rev)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android', 1)$q$,
  '23505', 'active ad revenue primary key (reporting_date, campaign_id)');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fact_skan_daily (postback_date, campaign_id, app_id, installs, conversion_values, revenue_estimated)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a1', 12,
             '{"0": 5, "12": 7}', 3.5)$q$,
  'skan insert');
SELECT pg_temp.expect_equal(
  (SELECT estimated FROM fact_skan_daily WHERE postback_date = '2026-12-05'), true, 'skan rows default to estimated');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_skan_daily (postback_date, campaign_id, app_id)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a1')$q$,
  '23505', 'skan primary key (postback_date, campaign_id)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fact_skan_daily (postback_date, campaign_id, app_id, conversion_values)
     VALUES ('2026-12-06', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a1', '[1]')$q$,
  '23514', 'skan conversion_values must be an object');

-- Rollups
SELECT pg_temp.expect_ok(
  $q$INSERT INTO agg_app_hourly_spend (reporting_date, reporting_hour, app_id, os, platform_code, spend_usd,
       spend_original_by_ccy, impressions, link_clicks)
     VALUES ('2026-12-05', 3, '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 48.568419,
             '{"VND": "1234567.891234"}', 1000, 40)$q$,
  'agg_app_hourly_spend insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO agg_app_hourly_spend (reporting_date, reporting_hour, app_id, os, platform_code, spend_usd)
     VALUES ('2026-12-05', 3, '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 1)$q$,
  '23505', 'agg_app_hourly_spend primary key');
SELECT pg_temp.expect_error(
  $q$INSERT INTO agg_app_hourly_spend (reporting_date, reporting_hour, app_id, os, platform_code, spend_usd)
     VALUES ('2026-12-05', 4, NULL, 'android', 'meta', 1)$q$,
  '23502', 'agg_app_hourly_spend excludes unmapped campaigns (app_id NOT NULL)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO agg_app_hourly_spend (reporting_date, reporting_hour, app_id, os, platform_code, spend_usd,
       spend_original_by_ccy)
     VALUES ('2026-12-05', 4, '00000000-0000-0000-0000-0000000000a0', 'android', 'meta', 1, '[]')$q$,
  '23514', 'agg_app_hourly_spend spend_original_by_ccy is an object');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO agg_campaign_daily (reporting_date, campaign_id, app_id, os, platform_code, spend_usd, impressions,
       link_clicks, all_clicks)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000d0', '00000000-0000-0000-0000-0000000000a0',
             'android', 'meta', 48.568419, 1000, 40, 55)$q$,
  'agg_campaign_daily insert');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO agg_campaign_daily (reporting_date, campaign_id, app_id, os, platform_code, spend_usd)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000d1', NULL, NULL, 'meta', 5)$q$,
  'agg_campaign_daily keeps unmapped campaigns visible (app_id NULL)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO agg_campaign_daily (reporting_date, campaign_id, platform_code, spend_usd)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000d0', 'meta', 1)$q$,
  '23505', 'agg_campaign_daily primary key');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd, impressions)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000f0', 'meta', '00000000-0000-0000-0000-0000000000a0',
             'android', 10, 500)$q$,
  'agg_creative_daily insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd)
     VALUES ('2026-12-05', '00000000-0000-0000-0000-0000000000f0', 'meta', '00000000-0000-0000-0000-0000000000a0',
             'android', 1)$q$,
  '23505', 'agg_creative_daily primary key');

-- fx_daily_rates: USD -> currency, an override lives beside the provider rate and wins in fx_effective_rates
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider)
     VALUES ('2026-12-05', 'USD', 'VND', 25420.0000, 'vietcombank'),
            ('2026-12-05', 'USD', 'IDR', 16000, 'open_er_api'),
            ('2026-12-06', 'USD', 'VND', 25420.0000, 'vietcombank')$q$,
  'fx rates insert');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider, is_override)
     VALUES ('2026-12-05', 'USD', 'VND', 25500.0000, 'admin', true)$q$,
  'fx override coexists with the provider rate for the same day');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider)
     VALUES ('2026-12-05', 'USD', 'VND', 25421, 'vietcombank')$q$,
  '23505', 'fx primary key (rate_date, source, target, is_override)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider)
     VALUES ('2026-12-08', 'USD', 'VND', 0, 'vietcombank')$q$,
  '23514', 'fx rate must be positive');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider)
     VALUES ('2026-12-08', 'USD', 'USD', 1, 'vietcombank')$q$,
  '23514', 'fx source and target differ');
SELECT pg_temp.expect_error(
  $q$INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider)
     VALUES ('2026-12-08', 'usd', 'VND', 1, 'vietcombank')$q$,
  '23514', 'fx currency code format');
SELECT pg_temp.expect_equal(
  (SELECT rate::text FROM fx_effective_rates WHERE rate_date = '2026-12-05' AND target_currency = 'VND'),
  '25500.00000000', 'fx_effective_rates prefers the override');
SELECT pg_temp.expect_equal(
  (SELECT rate::text FROM fx_effective_rates WHERE rate_date = '2026-12-06' AND target_currency = 'VND'),
  '25420.00000000', 'fx_effective_rates falls back to the provider rate');
SELECT pg_temp.expect_equal(
  (SELECT count(*)::int FROM fx_effective_rates WHERE rate_date = '2026-12-05'), 2,
  'fx_effective_rates has one row per day and currency');

-- ingestion_watermarks: Ad Account rows are keyed by ad_account_id, Adjust rows by the app token (ingest-raw.v1)
SELECT pg_temp.expect_ok(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 3, 'delivery')$q$,
  'watermark insert defaults to pending');
SELECT pg_temp.expect_equal(
  (SELECT status || ' ' || platform_code || ' ' || account_ref FROM ingestion_watermarks WHERE reporting_hour = 3),
  'pending meta 00000000-0000-0000-0000-0000000000c0', 'watermark default status, platform_code and account_ref');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 3, 'delivery')$q$,
  '23505', 'watermark primary key (source, account, date, hour, kind)');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status,
       payload_sha256, r2_key, fx_provisional, last_synced_at)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 4, 'delivery', 'ok',
             repeat('a', 64), 'raw/meta/2026-12-05/act_fact_' || repeat('a', 64) || '.json.zst', true, now())$q$,
  'watermark ok with payload');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 5, 'delivery', 'gap_retrying'),
            ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 6, 'delivery', 'anomaly_hold')$q$,
  'watermark gap_retrying and anomaly_hold');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 7, 'delivery', 'done')$q$,
  '23514', 'watermark status domain');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 24, 'delivery')$q$,
  '23514', 'watermark hour range');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind,
       hourly_unavailable)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-09-20', 0, 'delivery', true),
            ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 0, 'structure', false)$q$,
  'watermark: day-level backfill row on hour 0 and a structure pull');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind,
       hourly_unavailable)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-09-20', 5, 'delivery', true)$q$,
  '23514', 'watermark hourly_unavailable only on hour 0');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind,
       payload_sha256)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 8, 'delivery', 'xyz')$q$,
  '23514', 'watermark sha256 format');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind)
     VALUES ('meta', gen_random_uuid(), '2026-12-05', 8, 'delivery')$q$,
  '23503', 'watermark ad account foreign key');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind)
     VALUES ('snapchat', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 8, 'delivery')$q$,
  '23503', 'watermark source of an Ad Account row must be a known Ad Platform');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 8, 'cohort')$q$,
  '23514', 'Ad Account rows only carry delivery, structure and delivery_country');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 0, 'delivery_country')$q$,
  'delivery_country watermark of an Ad Account');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, reporting_date, reporting_hour, kind)
     VALUES ('meta', '2026-12-05', 8, 'delivery')$q$,
  '23502', 'Ad Platform rows need an ad_account_id (account_ref is NOT NULL)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, adjust_app_token, reporting_date, reporting_hour, kind)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', 'tok', '2026-12-05', 8, 'delivery')$q$,
  '23514', 'Ad Platform rows carry no Adjust app token');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, account_ref, reporting_date, reporting_hour, kind)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', 'x', '2026-12-05', 8, 'delivery')$q$,
  '428C9', 'account_ref is generated, never written');

-- Adjust rows: every Adjust kind of ingest-raw.v1, keyed by app token, no Ad Account
SELECT pg_temp.expect_ok(
  $q$INSERT INTO ingestion_watermarks (source, adjust_app_token, reporting_date, reporting_hour, kind, status,
       payload_sha256)
     VALUES ('adjust', 'abc123token', '2026-12-05', 0, 'cohort', 'ok', repeat('b', 64)),
            ('adjust', 'abc123token', '2026-12-05', 0, 'active_ad_revenue', 'ok', repeat('c', 64)),
            ('adjust', 'abc123token', '2026-12-05', 0, 'skan', 'pending', NULL),
            ('adjust', 'abc123token', '2026-12-05', 9, 'active_ad_revenue', 'pending', NULL)$q$,
  'Adjust cohort, active_ad_revenue and skan watermarks');
SELECT pg_temp.expect_equal(
  (SELECT coalesce(platform_code, '-') || ' ' || account_ref FROM ingestion_watermarks
    WHERE source = 'adjust' AND kind = 'cohort'),
  '- abc123token', 'Adjust row has no platform_code and account_ref is the app token');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, adjust_app_token, reporting_date, reporting_hour, kind)
     VALUES ('adjust', 'abc123token', '2026-12-05', 0, 'cohort')$q$,
  '23505', 'Adjust watermark primary key');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, adjust_app_token, reporting_date, reporting_hour, kind)
     VALUES ('adjust', 'abc123token', '2026-12-05', 1, 'delivery')$q$,
  '23514', 'Adjust rows only carry cohort, active_ad_revenue, skan and cohort_country');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO ingestion_watermarks (source, adjust_app_token, reporting_date, reporting_hour, kind)
     VALUES ('adjust', 'abc123token', '2026-12-05', 0, 'cohort_country')$q$,
  'Adjust cohort_country watermark');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, adjust_app_token, reporting_date, reporting_hour, kind)
     VALUES ('adjust', 'abc123token', '2026-12-05', 0, 'delivery_country')$q$,
  '23514', 'delivery_country belongs to an Ad Account');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, reporting_date, reporting_hour, kind)
     VALUES ('adjust', '2026-12-05', 1, 'cohort')$q$,
  '23502', 'Adjust rows need an app token (account_ref is NOT NULL)');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, adjust_app_token, reporting_date, reporting_hour, kind)
     VALUES ('adjust', '00000000-0000-0000-0000-0000000000c0', 'abc123token', '2026-12-05', 1, 'cohort')$q$,
  '23514', 'Adjust rows carry no ad_account_id');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, adjust_app_token, reporting_date, reporting_hour, kind)
     VALUES ('adjust', '', '2026-12-05', 1, 'cohort')$q$,
  '23514', 'Adjust app token is not empty');
SELECT pg_temp.expect_error(
  $q$INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind)
     VALUES ('Meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 8, 'delivery')$q$,
  '23514', 'watermark source format');

-- SHA-256 dedup (FR-ING-04): the writer upserts on the primary key and skips an unchanged payload
DO $$
DECLARE
  n integer;
BEGIN
  INSERT INTO ingestion_watermarks AS w (source, adjust_app_token, reporting_date, reporting_hour, kind, status,
    payload_sha256)
  VALUES ('adjust', 'abc123token', '2026-12-05', 0, 'cohort', 'ok', repeat('b', 64))
  ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind) DO UPDATE
    SET payload_sha256 = EXCLUDED.payload_sha256, last_synced_at = now()
    WHERE w.payload_sha256 IS DISTINCT FROM EXCLUDED.payload_sha256;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM pg_temp.expect_equal(n, 0, 'unchanged Adjust payload is skipped');
  INSERT INTO ingestion_watermarks AS w (source, adjust_app_token, reporting_date, reporting_hour, kind, status,
    payload_sha256)
  VALUES ('adjust', 'abc123token', '2026-12-05', 0, 'cohort', 'ok', repeat('d', 64))
  ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind) DO UPDATE
    SET payload_sha256 = EXCLUDED.payload_sha256, last_synced_at = now()
    WHERE w.payload_sha256 IS DISTINCT FROM EXCLUDED.payload_sha256;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM pg_temp.expect_equal(n, 1, 'changed Adjust payload is written');
  INSERT INTO ingestion_watermarks AS w (source, ad_account_id, reporting_date, reporting_hour, kind, status,
    payload_sha256)
  VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 4, 'delivery', 'ok', repeat('a', 64))
  ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind) DO UPDATE
    SET payload_sha256 = EXCLUDED.payload_sha256, last_synced_at = now()
    WHERE w.payload_sha256 IS DISTINCT FROM EXCLUDED.payload_sha256;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM pg_temp.expect_equal(n, 0, 'unchanged Ad Account payload is skipped');
END $$;

-- anomaly_holds reference an Ad Account watermark and allow one open hold per watermark and rule
SELECT pg_temp.expect_ok(
  $q$INSERT INTO anomaly_holds (source, ad_account_id, reporting_date, reporting_hour, kind, rule, observed, baseline)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 6, 'delivery', 'spend_spike', 900, 200)$q$,
  'anomaly hold insert');
SELECT pg_temp.expect_equal(
  (SELECT status || ' ' || (created_at IS NOT NULL)::text FROM anomaly_holds WHERE rule = 'spend_spike'),
  'open true', 'anomaly hold starts open with created_at');
SELECT pg_temp.expect_error(
  $q$INSERT INTO anomaly_holds (source, ad_account_id, reporting_date, reporting_hour, kind, rule, observed, baseline)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 6, 'delivery', 'spend_spike', 950, 200)$q$,
  '23505', 'one open hold per watermark and rule');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO anomaly_holds (source, ad_account_id, reporting_date, reporting_hour, kind, rule, observed, baseline)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 6, 'delivery', 'click_drop', 5, 100)$q$,
  'a different rule can hold the same watermark');
SELECT pg_temp.expect_error(
  $q$INSERT INTO anomaly_holds (source, ad_account_id, reporting_date, reporting_hour, kind, rule, observed, baseline)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 20, 'delivery', 'spend_spike', 1, 1)$q$,
  '23503', 'anomaly hold needs an existing watermark');
SELECT pg_temp.expect_error(
  $q$UPDATE anomaly_holds SET status = 'released' WHERE rule = 'spend_spike'$q$,
  '23514', 'a resolved hold needs resolved_at');
SELECT pg_temp.expect_ok(
  $q$UPDATE anomaly_holds SET status = 'released', resolved_at = now(), resolved_by = gen_random_uuid()
     WHERE rule = 'spend_spike'$q$,
  'operator release records the resolver');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO anomaly_holds (source, ad_account_id, reporting_date, reporting_hour, kind, rule, observed, baseline)
     VALUES ('meta', '00000000-0000-0000-0000-0000000000c0', '2026-12-05', 6, 'delivery', 'spend_spike', 800, 200)$q$,
  'a released hold does not block a new open hold');
SELECT pg_temp.expect_ok(
  $q$UPDATE anomaly_holds SET status = 'released', resolved_at = now() WHERE rule = 'click_drop'$q$,
  'automatic release is released with no resolver');
SELECT pg_temp.expect_error(
  $q$UPDATE anomaly_holds SET resolved_by = gen_random_uuid()
     WHERE rule = 'spend_spike' AND status = 'open'$q$,
  '23514', 'an open hold has no resolver');
SELECT pg_temp.expect_error(
  $q$UPDATE anomaly_holds SET status = 'auto_released', resolved_at = now() WHERE rule = 'click_drop'$q$,
  '23514', 'anomaly hold status domain matches AnomalyHoldStatus (open, released)');

-- spend_revisions
SELECT pg_temp.expect_ok(
  $q$INSERT INTO spend_revisions (reporting_date, ad_account_id, old_spend_usd, new_spend_usd)
     VALUES ('2026-12-01', '00000000-0000-0000-0000-0000000000c0', 100.000000, 112.500000)$q$,
  'spend revision insert');
SELECT pg_temp.expect_error(
  $q$INSERT INTO spend_revisions (reporting_date, ad_account_id, old_spend_usd, new_spend_usd)
     VALUES ('2026-12-01', '00000000-0000-0000-0000-0000000000c0', 100, 100)$q$,
  '23514', 'a revision must change spend');
SELECT pg_temp.expect_error(
  $q$INSERT INTO spend_revisions (reporting_date, ad_account_id, old_spend_usd, new_spend_usd)
     VALUES ('2026-12-01', '00000000-0000-0000-0000-0000000000c0', -1, 5)$q$,
  '23514', 'revision spend cannot be negative');
SELECT pg_temp.expect_error(
  $q$INSERT INTO spend_revisions (reporting_date, ad_account_id, old_spend_usd, new_spend_usd)
     VALUES ('2026-12-01', gen_random_uuid(), 1, 2)$q$,
  '23503', 'revision ad account foreign key');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO spend_revisions (reporting_date, ad_account_id, old_spend_usd, new_spend_usd)
     VALUES ('2026-12-01', '00000000-0000-0000-0000-0000000000c0', 112.5, 100)$q$,
  'several revisions of the same day are kept (append only)');

-- data_health_alerts: every kind of the OpenAPI DataHealthAlertKind enum
DO $$
DECLARE
  k text;
  n integer := 0;
BEGIN
  FOREACH k IN ARRAY ARRAY['gap', 'anomaly', 'orphan_campaign', 'untracked_account', 'unmapped_campaign',
                           'enrichment_down', 'fx_provisional', 'app_mapping_conflict', 'credential_error',
                           'ai_key_error']
  LOOP
    INSERT INTO data_health_alerts (kind, ref) VALUES (k, jsonb_build_object('n', n));
    n := n + 1;
  END LOOP;
  PERFORM pg_temp.expect_equal((SELECT count(*)::int FROM data_health_alerts), 10, 'all alert kinds accepted');
  PERFORM pg_temp.expect_equal(
    (SELECT status FROM data_health_alerts WHERE kind = 'gap'), 'open', 'alert status defaults to open');
END $$;
SELECT pg_temp.expect_error(
  $q$INSERT INTO data_health_alerts (kind, ref) VALUES ('mystery', '{}')$q$, '23514', 'alert kind domain');
SELECT pg_temp.expect_error(
  $q$INSERT INTO data_health_alerts (kind, ref, status, resolved_at) VALUES ('gap', '{"a": 1}', 'closed', now())$q$,
  '23514', 'alert status domain');
SELECT pg_temp.expect_error(
  $q$INSERT INTO data_health_alerts (kind, ref) VALUES ('gap', '[]')$q$, '23514', 'alert ref is an object');
SELECT pg_temp.expect_error(
  $q$INSERT INTO data_health_alerts (kind, ref) VALUES ('gap', '{"n": 0}')$q$,
  '23505', 'one open alert per kind and ref');
SELECT pg_temp.expect_ok(
  $q$UPDATE data_health_alerts SET status = 'resolved', resolved_at = now() WHERE kind = 'gap'$q$, 'resolve alert');
SELECT pg_temp.expect_ok(
  $q$INSERT INTO data_health_alerts (kind, ref) VALUES ('gap', '{"n": 0}')$q$,
  'a resolved alert does not block a new open one');
SELECT pg_temp.expect_error(
  $q$UPDATE data_health_alerts SET status = 'resolved' WHERE kind = 'anomaly'$q$,
  '23514', 'a resolved alert needs resolved_at');

ROLLBACK;
\echo fact schema checks passed

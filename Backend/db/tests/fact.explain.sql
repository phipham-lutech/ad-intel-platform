-- Cost Export plan check on the sample data of fact.sample.sql (one App and OS, 31 days across two partitions).
-- The plan must use Index Only Scan with no heap fetch and must not touch partitions outside the date range.
\set ON_ERROR_STOP on

SELECT count(*) AS fact_rows FROM fact_delivery_hourly \gset
\echo fact_delivery_hourly rows: :fact_rows
SELECT :fact_rows >= 1000000 AS enough_rows \gset
\if :enough_rows
\else
  \echo FAIL sample data: fewer than 1,000,000 rows in fact_delivery_hourly
  SELECT 1 / 0;
\endif

CREATE FUNCTION pg_temp.check_plan(label text, query text, expected_partitions integer) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  raw json;
  plan jsonb;
  nodes jsonb;
  scanned integer;
  heap_fetches bigint;
BEGIN
  EXECUTE 'EXPLAIN (ANALYZE, FORMAT JSON) ' || query INTO raw;
  plan := raw::jsonb;
  nodes := jsonb_path_query_array(plan, '$.**."Node Type"');
  RAISE NOTICE '% plan nodes: %', label, nodes;
  IF NOT jsonb_path_exists(plan, '$.** ? (@."Node Type" like_regex "Index Only Scan")') THEN
    RAISE EXCEPTION 'FAIL %: no Index Only Scan in plan %', label, nodes;
  END IF;
  IF jsonb_path_exists(plan, '$.** ? (@."Node Type" like_regex "^(Parallel )?(Seq Scan|Index Scan|Bitmap Heap Scan)$")')
  THEN
    RAISE EXCEPTION 'FAIL %: plan has a scan that reads the heap %', label, nodes;
  END IF;
  SELECT coalesce(sum(v::text::bigint), 0) INTO heap_fetches
  FROM jsonb_path_query(plan, '$.**."Heap Fetches"') AS v;
  IF heap_fetches <> 0 THEN
    RAISE EXCEPTION 'FAIL %: Index Only Scan did % heap fetches, run VACUUM first', label, heap_fetches;
  END IF;
  SELECT count(DISTINCT v::text) INTO scanned
  FROM jsonb_path_query(plan, '$.** ? (@."Node Type" like_regex "Index Only Scan")."Relation Name"') AS v;
  IF scanned <> expected_partitions THEN
    RAISE EXCEPTION 'FAIL %: scanned % relations, expected % (partition pruning)', label, scanned, expected_partitions;
  END IF;
END;
$$;

SELECT pg_temp.check_plan(
  'fact_delivery_hourly cost export',
  $q$SELECT reporting_date, reporting_hour, sum(spend_usd)
     FROM fact_delivery_hourly
     WHERE app_id = '00000000-0000-0000-0000-0000000e0301' AND os = 'android'
       AND reporting_date BETWEEN date '2026-11-15' AND date '2026-12-15'
     GROUP BY reporting_date, reporting_hour
     ORDER BY reporting_date, reporting_hour$q$,
  2);

SELECT pg_temp.check_plan(
  'agg_app_hourly_spend cost export',
  $q$SELECT reporting_date, reporting_hour, platform_code, spend_usd, fx_provisional
     FROM agg_app_hourly_spend
     WHERE app_id = '00000000-0000-0000-0000-0000000e0301' AND os = 'android'
       AND reporting_date BETWEEN date '2026-11-15' AND date '2026-12-15'
     ORDER BY reporting_date, reporting_hour$q$,
  1);

\echo cost export plans use Index Only Scan

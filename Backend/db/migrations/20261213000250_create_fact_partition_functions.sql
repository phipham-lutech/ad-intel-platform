-- migrate:up
CREATE FUNCTION ensure_fact_partitions(from_date date, to_date date) RETURNS integer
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

COMMENT ON FUNCTION ensure_fact_partitions(date, date) IS
  'Creates the missing monthly partitions of every fact table that cover from_date .. to_date. Idempotent, returns the '
  'number created, and only locks a fact table while it creates a partition (short ACCESS EXCLUSIVE, lock_timeout 10 '
  's, the caller retries). A row outside every partition is rejected, so a writer calls it for the date range of a '
  'batch before COPY.';

CREATE FUNCTION ensure_fact_partitions_ahead(months_ahead integer DEFAULT 2) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
BEGIN
  IF months_ahead IS NULL OR months_ahead < 0 THEN
    RAISE EXCEPTION 'ensure_fact_partitions_ahead: months_ahead must be >= 0, got %', months_ahead
      USING ERRCODE = '22023';
  END IF;
  RETURN ensure_fact_partitions(today, (date_trunc('month', today) + make_interval(months => months_ahead))::date);
END;
$$;

COMMENT ON FUNCTION ensure_fact_partitions_ahead(integer) IS
  'Creates the partitions from the current Reporting Date month up to months_ahead months later. Run it at least '
  'monthly.';

-- Three months back cover the 90 day backfill and the 60 day cohort window, two months ahead cover the schedule.
SELECT ensure_fact_partitions(
  (date_trunc('month', (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) - interval '3 months')::date,
  (date_trunc('month', (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) + interval '2 months')::date);

-- migrate:down
DROP FUNCTION ensure_fact_partitions_ahead(integer);
DROP FUNCTION ensure_fact_partitions(date, date);

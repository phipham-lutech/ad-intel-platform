-- migrate:up
-- The Creative rollup and the pass over moved Creative links read the facts of single Ads. The primary key starts with
-- the date and the hour, so finding the days of one Ad read every month partition.
CREATE INDEX fact_delivery_hourly_ad_date_idx ON fact_delivery_hourly (ad_id, reporting_date);

-- migrate:down
DROP INDEX fact_delivery_hourly_ad_date_idx;

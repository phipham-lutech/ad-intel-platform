-- migrate:up
-- The anomaly check reads the stored hours of one Ad Account through its campaigns. The only index on campaign_id was
-- the partial one for Unmapped Campaign rows, so each check read the whole month partition.
CREATE INDEX fact_delivery_hourly_campaign_slot_idx
  ON fact_delivery_hourly (campaign_id, reporting_date, reporting_hour);

-- migrate:down
DROP INDEX fact_delivery_hourly_campaign_slot_idx;

-- migrate:up
-- The staging table is empty between batches, so its statistics often say 0 rows and the writer's joins become nested
-- loops. Looking a slot up by its whole key keeps those cheap; by batch_id alone each probe read the whole batch.
CREATE INDEX stg_fact_delivery_hourly_slot_idx
  ON stg_fact_delivery_hourly (batch_id, ad_id, reporting_date, reporting_hour);
DROP INDEX stg_fact_delivery_hourly_batch_id_idx;

-- migrate:down
CREATE INDEX stg_fact_delivery_hourly_batch_id_idx ON stg_fact_delivery_hourly (batch_id);
DROP INDEX stg_fact_delivery_hourly_slot_idx;

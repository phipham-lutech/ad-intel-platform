-- migrate:up
-- A backfill plan per Ad Account and pull kind: an Ad Account whose delivery backfill is planned or done still gets its
-- delivery_country backfill, planned on its own row.
ALTER TABLE backfill_plans
  ADD COLUMN kind text NOT NULL DEFAULT 'delivery' CHECK (kind IN ('delivery', 'delivery_country'));
ALTER TABLE backfill_plans DROP CONSTRAINT backfill_plans_pkey;
ALTER TABLE backfill_plans ADD PRIMARY KEY (ad_account_id, kind);

COMMENT ON COLUMN backfill_plans.kind IS
  'The ingestion_watermarks kind the plan seeded and waits for: delivery (hourly or day rows) or delivery_country.';

-- migrate:down
DELETE FROM backfill_plans WHERE kind <> 'delivery';
ALTER TABLE backfill_plans DROP CONSTRAINT backfill_plans_pkey;
ALTER TABLE backfill_plans ADD PRIMARY KEY (ad_account_id);
ALTER TABLE backfill_plans DROP COLUMN kind;

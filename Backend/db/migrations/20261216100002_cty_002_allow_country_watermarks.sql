-- migrate:up
-- The country pulls keep their own watermarks: delivery_country per Ad Account and day, cohort_country per Adjust app
-- token and install day, both on reporting_hour 0. Data Health and backfill read them like the other kinds.
ALTER TABLE ingestion_watermarks DROP CONSTRAINT ingestion_watermarks_scope_check;
ALTER TABLE ingestion_watermarks ADD CONSTRAINT ingestion_watermarks_scope_check CHECK (
  (source = 'adjust' AND ad_account_id IS NULL AND adjust_app_token IS NOT NULL
    AND kind IN ('cohort', 'active_ad_revenue', 'skan', 'cohort_country'))
  OR (source <> 'adjust' AND ad_account_id IS NOT NULL AND adjust_app_token IS NULL
    AND kind IN ('delivery', 'structure', 'delivery_country'))
);

-- migrate:down
DELETE FROM ingestion_watermarks WHERE kind IN ('delivery_country', 'cohort_country');
ALTER TABLE ingestion_watermarks DROP CONSTRAINT ingestion_watermarks_scope_check;
ALTER TABLE ingestion_watermarks ADD CONSTRAINT ingestion_watermarks_scope_check CHECK (
  (source = 'adjust' AND ad_account_id IS NULL AND adjust_app_token IS NOT NULL
    AND kind IN ('cohort', 'active_ad_revenue', 'skan'))
  OR (source <> 'adjust' AND ad_account_id IS NOT NULL AND adjust_app_token IS NULL
    AND kind IN ('delivery', 'structure'))
);

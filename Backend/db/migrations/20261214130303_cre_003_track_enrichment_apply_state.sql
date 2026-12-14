-- migrate:up
-- creative_id is the Creative an asset owns once enrichment-apply has linked it. A Creative belongs to at most one
-- asset, so pHash grouping can never merge two assets into one Creative. attempted_version and retry_at schedule
-- rows whose Platform Media are still missing: a row is retried when retry_at has passed, and is fresh again when the
-- puller stores a newer source_updated_at than the attempted one.
ALTER TABLE creative_enrichment_staging
  ADD COLUMN creative_id uuid REFERENCES creatives (id) ON DELETE SET NULL,
  ADD COLUMN attempted_version timestamptz,
  ADD COLUMN retry_at timestamptz;

CREATE UNIQUE INDEX creative_enrichment_staging_creative_idx ON creative_enrichment_staging (creative_id)
  WHERE creative_id IS NOT NULL;

-- migrate:down
DROP INDEX creative_enrichment_staging_creative_idx;
ALTER TABLE creative_enrichment_staging
  DROP COLUMN retry_at,
  DROP COLUMN attempted_version,
  DROP COLUMN creative_id;

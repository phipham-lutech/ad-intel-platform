-- migrate:up
-- A suspicious hour is written as its source returned it (ANOMALY_BLOCKING off) and only marked here, so the status
-- state machine that the gap detector, the heatmap and the backfill read stays exactly as it was.
ALTER TABLE ingestion_watermarks
  ADD COLUMN suspect boolean NOT NULL DEFAULT false,
  ADD COLUMN suspect_checked_at timestamptz;

COMMENT ON COLUMN ingestion_watermarks.suspect IS
  'Anomaly rule fired on this hour but the hour was written anyway. Cleared by a re-pull that looks normal, or by reconciliation.';

CREATE INDEX ingestion_watermarks_suspect_idx ON ingestion_watermarks (reporting_date DESC) WHERE suspect;

-- migrate:down
DROP INDEX IF EXISTS ingestion_watermarks_suspect_idx;
ALTER TABLE ingestion_watermarks
  DROP COLUMN IF EXISTS suspect_checked_at,
  DROP COLUMN IF EXISTS suspect;

-- migrate:up
-- When a pull last fetched exactly the payload a watermark was written from. A worker that fetches the same payload
-- again publishes nothing, so last_synced_at keeps the time of the last change; an account that spends nothing all
-- day would look hours behind. Freshness reads greatest(last_synced_at, checked_at). The ingest guard against stale
-- batches keeps reading last_synced_at alone.
ALTER TABLE ingestion_watermarks ADD COLUMN checked_at timestamptz;

COMMENT ON COLUMN ingestion_watermarks.checked_at IS
  'Last time a pull fetched the payload this watermark was written from (same payload_sha256) and published nothing. '
  'Freshness is greatest(last_synced_at, checked_at).';

-- migrate:down
ALTER TABLE ingestion_watermarks DROP COLUMN checked_at;

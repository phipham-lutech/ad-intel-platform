-- migrate:up
-- A thumbnail that could not be downloaded or decoded is recorded against the URL that failed. The media is pending
-- again when phash_retry_at has passed, or when structure sync stores a different thumbnail_url. A NULL
-- phash_retry_at next to a phash_failed_url means the failure is permanent for that URL.
ALTER TABLE platform_media
  ADD COLUMN phash_failed_url text,
  ADD COLUMN phash_attempts integer NOT NULL DEFAULT 0 CHECK (phash_attempts >= 0),
  ADD COLUMN phash_retry_at timestamptz,
  ADD COLUMN phash_error text;

CREATE INDEX platform_media_phash_pending_idx ON platform_media (id)
  WHERE phash IS NULL AND thumbnail_url IS NOT NULL;

-- migrate:down
DROP INDEX platform_media_phash_pending_idx;
ALTER TABLE platform_media
  DROP COLUMN phash_error,
  DROP COLUMN phash_retry_at,
  DROP COLUMN phash_attempts,
  DROP COLUMN phash_failed_url;

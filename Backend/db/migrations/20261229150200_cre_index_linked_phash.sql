-- migrate:up
-- Finding the nearest pHash compares a new hash with every linked one, for each new Platform Media. This index holds
-- all that comparison needs, so it reads about a thousand index pages, not the 22,000 table pages around them. The
-- condition is the one in apps/workers/src/creative-identity/pg-identity-store.ts: change them together.
CREATE INDEX platform_media_linked_phash_idx ON platform_media (phash) INCLUDE (creative_id, created_at, id)
  WHERE creative_id IS NOT NULL AND phash ~ '^[0-9a-f]{16}$';
DROP INDEX platform_media_phash_idx;

-- migrate:down
CREATE INDEX platform_media_phash_idx ON platform_media (phash) WHERE phash IS NOT NULL;
DROP INDEX platform_media_linked_phash_idx;

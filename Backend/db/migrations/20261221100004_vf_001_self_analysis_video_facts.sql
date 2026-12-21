-- migrate:up
-- ad-intel analyzes the videos itself (job video-facts): it streams the file from Meta, makes a 480p proxy, asks Gemini
-- and keeps only the facts. A row now says who wrote it; the proxy hash lets a video that Meta lists under several ids
-- be analyzed once; asset_id stays for the rows that came from the Ads Management feed.
ALTER TABLE creative_video_facts
  ADD COLUMN source text NOT NULL DEFAULT 'ads_management' CHECK (source IN ('ads_management', 'self')),
  ADD COLUMN sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ALTER COLUMN asset_id DROP NOT NULL,
  ADD CONSTRAINT creative_video_facts_feed_asset CHECK (source <> 'ads_management' OR asset_id IS NOT NULL);

CREATE INDEX creative_video_facts_sha256_idx ON creative_video_facts (sha256, facts_version)
  WHERE status = 'ready' AND sha256 IS NOT NULL;

COMMENT ON COLUMN creative_video_facts.source IS
  'self: written by the video-facts job of ad-intel. ads_management: applied from the enrichment feed (no longer '
  'written; kept for rows that already exist).';
COMMENT ON COLUMN creative_video_facts.sha256 IS
  'SHA-256 of the 480p proxy that was analyzed. Another video id with the same proxy takes these facts instead of '
  'paying for a second analysis.';
COMMENT ON COLUMN creative_video_facts.attempts IS
  'Analyses started for this video that ended in a failure; the job gives up after a few and retries the rest later.';

-- The request flow to Ads Management is gone: ad-intel no longer asks it to analyze anything.
DROP TABLE video_analysis_requests;

-- migrate:down
CREATE TABLE video_analysis_requests (
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  external_ref text NOT NULL CHECK (external_ref <> ''),
  ad_account_external_id text NOT NULL CHECK (ad_account_external_id <> ''),
  request_id text CHECK (request_id IS NULL OR request_id <> ''),
  status text NOT NULL CHECK (status IN ('queued', 'already_ready', 'rejected', 'failed', 'done')),
  reason text CHECK (reason IS NULL OR reason <> ''),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts > 0),
  requested_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  PRIMARY KEY (platform_code, external_ref)
);
CREATE INDEX video_analysis_requests_open_idx ON video_analysis_requests (requested_at)
  WHERE status IN ('queued', 'already_ready');

DROP INDEX creative_video_facts_sha256_idx;
DELETE FROM creative_video_facts WHERE asset_id IS NULL;
ALTER TABLE creative_video_facts
  DROP CONSTRAINT creative_video_facts_feed_asset,
  ALTER COLUMN asset_id SET NOT NULL,
  DROP COLUMN attempts,
  DROP COLUMN sha256,
  DROP COLUMN source;

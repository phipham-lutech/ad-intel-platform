-- migrate:up
ALTER TABLE creative_enrichment_staging
  ADD COLUMN video_facts_status text CHECK (video_facts_status IN ('ready', 'pending', 'failed', 'not_video')),
  ADD COLUMN video_facts_error text CHECK (video_facts_error IS NULL OR video_facts_error <> ''),
  ADD COLUMN video_facts jsonb CHECK (video_facts IS NULL OR jsonb_typeof(video_facts) = 'object'),
  ADD CONSTRAINT creative_enrichment_staging_video_facts_ready
    CHECK ((video_facts_status = 'ready') = (video_facts IS NOT NULL));

COMMENT ON COLUMN creative_enrichment_staging.video_facts IS
  'Raw video facts of the asset (contract enrichment-creatives.v2, docs/specs/2026-12-19-ads-management-video-facts-'
  'contract.md). NULL on v1 rows and whenever video_facts_status is not ready.';

CREATE TABLE creative_video_facts (
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  external_ref text NOT NULL CHECK (external_ref <> ''),
  asset_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('ready', 'pending', 'failed', 'not_video')),
  error text CHECK (error IS NULL OR error <> ''),
  facts_version integer CHECK (facts_version IS NULL OR facts_version > 0),
  model text CHECK (model IS NULL OR model <> ''),
  facts jsonb CHECK (facts IS NULL OR jsonb_typeof(facts) = 'object'),
  analyzed_at timestamptz,
  source_updated_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform_code, external_ref),
  CONSTRAINT creative_video_facts_ready CHECK (
    (status = 'ready') = (facts IS NOT NULL AND facts_version IS NOT NULL AND model IS NOT NULL
      AND analyzed_at IS NOT NULL)
  )
);

COMMENT ON TABLE creative_video_facts IS
  'Video facts of one platform video (Meta video_id = platform_media.external_ref), applied from '
  'creative_enrichment_staging. Neutral, timestamped observations written by Ads Management; the ai-attributes job '
  'turns them into Attributes with basis = video_facts. One row per video, the newest source_updated_at wins.';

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

COMMENT ON TABLE video_analysis_requests IS
  'Videos ad-intel asked Ads Management to analyze (POST /internal/v1/video-analyses) because a Creative crossed the '
  'spend threshold without video facts. One row per video, so a video is never requested twice while queued; the '
  'facts themselves arrive through the enrichment feed.';

CREATE INDEX video_analysis_requests_open_idx ON video_analysis_requests (requested_at)
  WHERE status IN ('queued', 'already_ready');

ALTER TABLE creative_attributes
  ADD COLUMN basis text CHECK (basis IS NULL OR basis IN ('video_facts', 'thumbnail', 'text')),
  ADD COLUMN evidence jsonb CHECK (evidence IS NULL OR jsonb_typeof(evidence) = 'array'),
  ADD CONSTRAINT creative_attributes_basis_ai_only CHECK (source = 'ai' OR (basis IS NULL AND evidence IS NULL));

COMMENT ON COLUMN creative_attributes.basis IS
  'What an ai value was read from: video_facts (Ads Management facts of the video), thumbnail (one still image and '
  'the ad name, capped to low confidence) or text (ad name and copy only). NULL for every other source.';
COMMENT ON COLUMN creative_attributes.evidence IS
  'Why the model chose the value: [{at_ms, quote}] pointing into the video facts (at_ms may be null for a thumbnail).';

-- migrate:down
ALTER TABLE creative_attributes
  DROP CONSTRAINT creative_attributes_basis_ai_only,
  DROP COLUMN evidence,
  DROP COLUMN basis;
DROP TABLE video_analysis_requests;
DROP TABLE creative_video_facts;
ALTER TABLE creative_enrichment_staging
  DROP CONSTRAINT creative_enrichment_staging_video_facts_ready,
  DROP COLUMN video_facts,
  DROP COLUMN video_facts_error,
  DROP COLUMN video_facts_status;

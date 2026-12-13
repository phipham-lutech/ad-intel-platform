-- migrate:up
CREATE TABLE creative_enrichment_staging (
  asset_id uuid PRIMARY KEY,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  original_name text NOT NULL CHECK (original_name <> ''),
  mime_type text NOT NULL CHECK (mime_type ~ '^(image|video)/[a-z0-9.+-]+$'),
  source_updated_at timestamptz NOT NULL,
  naming jsonb NOT NULL CHECK (jsonb_typeof(naming) = 'object'),
  media jsonb NOT NULL CHECK (jsonb_typeof(media) = 'object'),
  analysis jsonb CHECK (analysis IS NULL OR jsonb_typeof(analysis) = 'object'),
  platform_refs jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(platform_refs) = 'array'),
  ad_refs jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(ad_refs) = 'array'),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz
);

COMMENT ON TABLE creative_enrichment_staging IS
  'Raw copy of Ads Management creative enrichment (contract enrichment-creatives.v1), one row per asset_id. Written by '
  'the enrichment-sync puller only when source_updated_at advances; applied_at is reset to NULL on every change so the '
  'apply step (CRE-003) can pick up unapplied rows. Nothing here is Evaluation input.';

CREATE INDEX creative_enrichment_staging_unapplied_idx ON creative_enrichment_staging (source_updated_at)
  WHERE applied_at IS NULL;
CREATE INDEX creative_enrichment_staging_sha256_idx ON creative_enrichment_staging (sha256);

-- migrate:down
DROP TABLE creative_enrichment_staging;

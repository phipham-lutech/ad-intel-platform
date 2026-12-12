-- migrate:up
CREATE TABLE creatives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE platform_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  ad_account_id uuid NOT NULL REFERENCES ad_accounts (id),
  external_ref text NOT NULL CHECK (external_ref <> ''),
  kind text NOT NULL CHECK (kind IN ('video', 'image', 'playable')),
  thumbnail_url text,
  phash text,
  creative_id uuid REFERENCES creatives (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_media_account_external_ref_key UNIQUE (platform_code, ad_account_id, external_ref)
);

CREATE INDEX platform_media_creative_id_idx ON platform_media (creative_id);
CREATE INDEX platform_media_ad_account_id_idx ON platform_media (ad_account_id);
CREATE INDEX platform_media_phash_idx ON platform_media (phash) WHERE phash IS NOT NULL;

CREATE TABLE creative_links (
  creative_id uuid NOT NULL REFERENCES creatives (id) ON DELETE CASCADE,
  platform_media_id uuid NOT NULL REFERENCES platform_media (id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('enrichment', 'phash', 'manual')),
  confidence numeric(4, 3) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  decided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (creative_id, platform_media_id)
);

CREATE INDEX creative_links_platform_media_id_idx ON creative_links (platform_media_id);

-- migrate:down
DROP TABLE creative_links;
DROP TABLE platform_media;
DROP TABLE creatives;

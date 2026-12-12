-- migrate:up
CREATE TABLE campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  ad_account_id uuid NOT NULL REFERENCES ad_accounts (id),
  external_id text NOT NULL CHECK (external_id <> ''),
  app_id uuid REFERENCES apps (id),
  app_mapping_source text NOT NULL DEFAULT 'platform' CHECK (app_mapping_source IN ('platform', 'manual')),
  name text NOT NULL,
  status text NOT NULL,
  attribution_window text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT campaigns_platform_code_external_id_key UNIQUE (platform_code, external_id)
);

COMMENT ON COLUMN campaigns.name IS 'Display only. Identity is (platform_code, external_id), never name.';

CREATE INDEX campaigns_ad_account_id_idx ON campaigns (ad_account_id);
CREATE INDEX campaigns_app_id_idx ON campaigns (app_id);
CREATE INDEX campaigns_unmapped_idx ON campaigns (platform_code) WHERE app_id IS NULL;

CREATE TABLE ad_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES campaigns (id),
  external_id text NOT NULL CHECK (external_id <> ''),
  name text NOT NULL,
  CONSTRAINT ad_sets_campaign_id_external_id_key UNIQUE (campaign_id, external_id)
);

COMMENT ON TABLE ad_sets IS 'Reserved for later phases. Not used for scoring.';

CREATE TABLE ads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_set_id uuid REFERENCES ad_sets (id),
  campaign_id uuid NOT NULL REFERENCES campaigns (id),
  external_id text NOT NULL CHECK (external_id <> ''),
  name text NOT NULL,
  platform_media_id uuid REFERENCES platform_media (id),
  status text NOT NULL,
  CONSTRAINT ads_campaign_id_external_id_key UNIQUE (campaign_id, external_id)
);

CREATE INDEX ads_ad_set_id_idx ON ads (ad_set_id);
CREATE INDEX ads_platform_media_id_idx ON ads (platform_media_id);

-- migrate:down
DROP TABLE ads;
DROP TABLE ad_sets;
DROP TABLE campaigns;

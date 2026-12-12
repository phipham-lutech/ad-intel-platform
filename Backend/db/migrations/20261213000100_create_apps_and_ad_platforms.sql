-- migrate:up
CREATE TABLE apps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bundle_id text NOT NULL CHECK (bundle_id <> ''),
  os text NOT NULL CHECK (os IN ('android', 'ios')),
  name text NOT NULL,
  monetization text NOT NULL CHECK (monetization IN ('iaa', 'iap', 'sub', 'hybrid')),
  cohort_primary_age text NOT NULL DEFAULT 'd7' CHECK (cohort_primary_age IN ('d0', 'd1', 'd3', 'd7', 'd14', 'd30')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT apps_bundle_id_os_key UNIQUE (bundle_id, os)
);

CREATE TABLE ad_platforms (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  display_name text NOT NULL CHECK (display_name <> ''),
  is_active boolean NOT NULL DEFAULT true,
  field_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  timezone_cfg jsonb NOT NULL DEFAULT '{}'::jsonb
);

INSERT INTO ad_platforms (code, display_name, is_active, field_mapping, timezone_cfg) VALUES
  ('meta', 'Meta', true, '{}'::jsonb, '{"basis": "ad_account"}'::jsonb),
  ('google', 'Google Ads', true, '{}'::jsonb, '{"basis": "ad_account"}'::jsonb),
  ('tiktok', 'TikTok', true, '{}'::jsonb, '{"basis": "ad_account"}'::jsonb);

-- migrate:down
DROP TABLE ad_platforms;
DROP TABLE apps;

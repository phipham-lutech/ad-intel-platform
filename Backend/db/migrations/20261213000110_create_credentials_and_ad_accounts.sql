-- migrate:up
CREATE TABLE credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  kind text NOT NULL CHECK (kind <> ''),
  secret_enc text NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'error', 'disabled')),
  rotated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX credentials_platform_code_idx ON credentials (platform_code);

CREATE TABLE ad_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  external_id text NOT NULL CHECK (external_id <> ''),
  name text NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  timezone text NOT NULL CHECK (timezone <> ''),
  is_tracked boolean NOT NULL DEFAULT false,
  credential_id uuid REFERENCES credentials (id),
  last_seen_spend_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ad_accounts_platform_code_external_id_key UNIQUE (platform_code, external_id)
);

CREATE INDEX ad_accounts_credential_id_idx ON ad_accounts (credential_id);

-- migrate:down
DROP TABLE ad_accounts;
DROP TABLE credentials;

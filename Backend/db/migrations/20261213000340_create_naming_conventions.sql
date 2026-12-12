-- migrate:up
CREATE TABLE naming_conventions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_account_id uuid NOT NULL REFERENCES ad_accounts (id),
  version integer NOT NULL CHECK (version >= 1),
  fields jsonb NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT naming_conventions_account_version_key UNIQUE (ad_account_id, version)
);

CREATE UNIQUE INDEX naming_conventions_one_active_idx ON naming_conventions (ad_account_id) WHERE status = 'active';
CREATE INDEX naming_conventions_created_by_idx ON naming_conventions (created_by);

-- migrate:down
DROP TABLE naming_conventions;

-- migrate:up
-- A Cost Consumer is one internal service that reads the Cost Export. Each has its own key, signing secret, IP
-- allowlist and Store IDs, so one service can be revoked without touching the others.
CREATE TABLE cost_consumers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (name <> ''),
  key_prefix text NOT NULL CHECK (key_prefix <> ''),
  key_hash text NOT NULL CHECK (key_hash <> ''),
  signing_secret_ciphertext text NOT NULL CHECK (signing_secret_ciphertext <> ''),
  ip_allowlist cidr[] NOT NULL CHECK (cardinality(ip_allowlist) > 0),
  store_ids text[] NOT NULL CHECK (cardinality(store_ids) > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT cost_consumers_key_hash_key UNIQUE (key_hash),
  CONSTRAINT cost_consumers_name_key UNIQUE (name),
  CONSTRAINT cost_consumers_revoked_consistent CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);

COMMENT ON TABLE cost_consumers IS
  'Internal services that call GET /api/export/cost. The key is stored as SHA-256 hash only. The signing secret is '
  'stored encrypted because HMAC verification needs the original value.';
COMMENT ON COLUMN cost_consumers.store_ids IS
  'Store IDs (apps.store_id) this consumer may read. A request for any other Store ID is refused with STORE_ID_FORBIDDEN.';

-- migrate:down
DROP TABLE IF EXISTS cost_consumers;

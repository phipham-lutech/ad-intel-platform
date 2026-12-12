-- migrate:up
CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid REFERENCES users (id),
  actor_label text,
  action text NOT NULL CHECK (action <> ''),
  entity_type text NOT NULL CHECK (entity_type <> ''),
  entity_id text,
  before jsonb,
  after jsonb,
  ip text,
  request_id text
);

COMMENT ON TABLE audit_log IS 'Append only. Every write operation: who, what, when, before and after.';

CREATE INDEX audit_log_occurred_at_idx ON audit_log (occurred_at DESC);
CREATE INDEX audit_log_actor_user_id_idx ON audit_log (actor_user_id, occurred_at DESC);
CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id, occurred_at DESC);

CREATE FUNCTION audit_log_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append only (% rejected)', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (name <> ''),
  key_prefix text NOT NULL CHECK (key_prefix <> ''),
  key_hash text NOT NULL CHECK (key_hash <> ''),
  all_apps boolean NOT NULL DEFAULT false,
  app_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT api_keys_key_hash_key UNIQUE (key_hash),
  CONSTRAINT api_keys_scope_not_empty CHECK (all_apps OR cardinality(app_ids) > 0),
  CONSTRAINT api_keys_revoked_has_timestamp CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);

COMMENT ON COLUMN api_keys.key_hash IS 'Hash of the secret. The plain key is shown once at creation and never stored.';
COMMENT ON COLUMN api_keys.app_ids IS 'Apps the Cost Export key may read. Ignored when all_apps is true.';

CREATE INDEX api_keys_created_by_idx ON api_keys (created_by);

CREATE TABLE security_settings (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]*$'),
  value jsonb NOT NULL,
  updated_by uuid REFERENCES users (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO security_settings (key, value) VALUES
  ('require_2fa_all', 'false'::jsonb),
  ('max_failed_logins', '5'::jsonb),
  ('lockout_minutes', '15'::jsonb);

-- migrate:down
DROP TABLE security_settings;
DROP TABLE api_keys;
DROP TABLE audit_log;
DROP FUNCTION audit_log_append_only();

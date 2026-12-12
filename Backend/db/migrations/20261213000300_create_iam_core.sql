-- migrate:up
CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  name text NOT NULL CHECK (name <> ''),
  description text,
  require_2fa boolean NOT NULL DEFAULT false,
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT roles_code_key UNIQUE (code)
);

CREATE TABLE role_permissions (
  role_id uuid NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  permission text NOT NULL CHECK (permission ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  PRIMARY KEY (role_id, permission)
);

COMMENT ON COLUMN role_permissions.permission IS
  'Permission code feature.action. The catalog lives in code, not in the database.';

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email <> '' AND email = lower(email)),
  display_name text NOT NULL CHECK (display_name <> ''),
  password_hash text NOT NULL CHECK (password_hash <> ''),
  role_id uuid NOT NULL REFERENCES roles (id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  all_apps boolean NOT NULL DEFAULT false,
  failed_login_count integer NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until timestamptz,
  totp_secret_enc text,
  totp_enabled_at timestamptz,
  recovery_codes_hash jsonb,
  password_changed_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_key UNIQUE (email),
  CONSTRAINT users_totp_enabled_needs_secret CHECK (totp_enabled_at IS NULL OR totp_secret_enc IS NOT NULL)
);

COMMENT ON COLUMN users.all_apps IS 'true: App Scope covers every App. false: only Apps listed in user_app_scope.';
COMMENT ON COLUMN users.locked_until IS 'Temporary lock after repeated failed logins. Session state lives in Redis.';

CREATE INDEX users_role_id_idx ON users (role_id);

CREATE TABLE user_permission_overrides (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  permission text NOT NULL CHECK (permission ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  effect text NOT NULL CHECK (effect IN ('grant', 'revoke')),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, permission)
);

COMMENT ON TABLE user_permission_overrides IS 'Effective permissions = role permissions + grants - revokes.';

CREATE TABLE user_app_scope (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  app_id uuid NOT NULL REFERENCES apps (id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, app_id)
);

CREATE INDEX user_app_scope_app_id_idx ON user_app_scope (app_id);

-- migrate:down
DROP TABLE user_app_scope;
DROP TABLE user_permission_overrides;
DROP TABLE users;
DROP TABLE role_permissions;
DROP TABLE roles;

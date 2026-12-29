-- migrate:up
-- ADR 0019. A Role carries a level that says whom its holders manage, System Admin replaces the Super Admin flag, and
-- a Team ties Leaders to the Operators they manage. A database without Roles gets nothing here: the API seeds them.
ALTER TABLE roles
  ADD COLUMN level text NOT NULL DEFAULT 'member'
    CONSTRAINT roles_level_known CHECK (level IN ('system', 'branch', 'leader', 'member'));

-- Custom Roles make room for the new system Roles.
UPDATE roles SET code = code || '_' || left(id::text, 8)
WHERE NOT is_system AND code IN ('system_admin', 'branch_admin', 'leader');
UPDATE roles SET name = name || ' (custom)'
WHERE NOT is_system AND lower(name) IN ('system admin', 'branch admin', 'leader');

-- Whoever managed Users or Roles before keeps managing everybody but the System Admins.
UPDATE roles SET level = 'branch'
WHERE NOT is_system
  AND EXISTS (
    SELECT 1 FROM role_permissions held
    WHERE held.role_id = roles.id AND split_part(held.permission, '.', 1) IN ('users', 'roles')
  );

-- 2FA stays forced if it was forced for anybody who moves to this Role.
INSERT INTO roles (code, name, description, is_system, level, require_2fa)
SELECT 'system_admin', 'System Admin', 'Manages and sees everything', true, 'system',
       COALESCE(bool_or(r.require_2fa) FILTER (
         WHERE r.code = 'admin' OR EXISTS (SELECT 1 FROM users u WHERE u.role_id = r.id AND u.is_super_admin)
       ), false)
FROM roles r
HAVING count(*) > 0;

UPDATE users SET role_id = (SELECT id FROM roles WHERE code = 'system_admin'), updated_at = now()
WHERE is_super_admin;

UPDATE roles SET
  code = 'branch_admin', name = 'Branch Admin', level = 'branch',
  description = 'Manages everything except Data Health, audit, API keys and security'
WHERE is_system AND code = 'admin';
INSERT INTO role_permissions (role_id, permission)
SELECT held.role_id, added.permission
FROM role_permissions held
JOIN roles r ON r.id = held.role_id AND r.code = 'branch_admin'
JOIN (VALUES ('users.view', 'teams.view'), ('users.update', 'teams.manage')) AS added (needs, permission)
  ON added.needs = held.permission
ON CONFLICT (role_id, permission) DO NOTHING;
DELETE FROM role_permissions
WHERE role_id IN (SELECT id FROM roles WHERE is_system AND code = 'branch_admin')
  AND (split_part(permission, '.', 1) = 'data_health'
       OR permission IN ('audit.view', 'export_keys.manage', 'security.manage'));

DELETE FROM role_permissions
WHERE role_id IN (SELECT id FROM roles WHERE is_system AND code = 'operator')
  AND split_part(permission, '.', 1) = 'data_health';

WITH leader AS (
  INSERT INTO roles (code, name, description, is_system, level)
  SELECT 'leader', 'Leader', 'Does what an Operator does and manages the Operators of their Teams', true, 'leader'
  WHERE EXISTS (SELECT 1 FROM security_settings WHERE key = 'default_roles_seeded')
  RETURNING id
)
INSERT INTO role_permissions (role_id, permission)
SELECT leader.id, p.permission
FROM leader
CROSS JOIN unnest(ARRAY[
  'overview.view', 'campaigns.view', 'campaigns.request_recommendation', 'creatives.view', 'creatives.edit_attributes',
  'creatives.merge_split', 'creatives.request_recommendation', 'insights.view', 'insights.review', 'users.view',
  'users.update', 'teams.view'
]) AS p (permission);

UPDATE roles SET is_system = false WHERE is_system AND code = 'viewer';
DELETE FROM roles r
WHERE r.code = 'viewer' AND NOT r.is_system AND NOT EXISTS (SELECT 1 FROM users u WHERE u.role_id = r.id);

ALTER TABLE roles ADD CONSTRAINT roles_system_level_is_system CHECK (level <> 'system' OR is_system);
ALTER TABLE users
  DROP CONSTRAINT users_deleted_is_inert,
  DROP COLUMN is_super_admin,
  ADD CONSTRAINT users_deleted_is_inert CHECK (deleted_at IS NULL OR status = 'disabled');

CREATE TABLE teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (name <> ''),
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX teams_name_key ON teams (lower(name));

CREATE TABLE team_leaders (
  team_id uuid NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX team_leaders_user_id_idx ON team_leaders (user_id);

CREATE TABLE team_members (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams (id) ON DELETE CASCADE
);
CREATE INDEX team_members_team_id_idx ON team_members (team_id);

COMMENT ON COLUMN roles.level IS
  'Whom holders manage. system: everybody. branch: everybody but system. leader: members of their Teams. member: nobody.';
COMMENT ON TABLE team_members IS 'user_id is the key: a User is a member of at most one Team.';

-- migrate:down
DROP TABLE team_members;
DROP TABLE team_leaders;
DROP TABLE teams;
DELETE FROM role_permissions WHERE split_part(permission, '.', 1) = 'teams';
DELETE FROM user_permission_overrides WHERE split_part(permission, '.', 1) = 'teams';

-- Without levels, users.* and roles.* reach everybody, so whoever was limited to a Team loses them.
DELETE FROM user_permission_overrides o
USING users u, roles r
WHERE u.id = o.user_id AND r.id = u.role_id AND r.level IN ('leader', 'member')
  AND o.effect = 'grant' AND split_part(o.permission, '.', 1) IN ('users', 'roles');
DELETE FROM role_permissions
WHERE role_id IN (SELECT id FROM roles WHERE level IN ('leader', 'member'))
  AND split_part(permission, '.', 1) IN ('users', 'roles');

ALTER TABLE users
  DROP CONSTRAINT users_deleted_is_inert,
  ADD COLUMN is_super_admin boolean NOT NULL DEFAULT false;
UPDATE users SET is_super_admin = true WHERE role_id IN (SELECT id FROM roles WHERE level = 'system');
ALTER TABLE users
  ADD CONSTRAINT users_deleted_is_inert CHECK (deleted_at IS NULL OR (status = 'disabled' AND NOT is_super_admin));

UPDATE roles SET code = code || '_' || left(id::text, 8) WHERE NOT is_system AND code = 'admin';
UPDATE roles SET code = 'admin', name = 'Admin', description = 'Full administration'
WHERE is_system AND code = 'branch_admin';
INSERT INTO roles (code, name, description, is_system)
SELECT 'admin', 'Admin', 'Full administration', true
WHERE EXISTS (SELECT 1 FROM roles WHERE level = 'system')
ON CONFLICT (code) DO NOTHING;
UPDATE roles SET require_2fa = true
WHERE is_system AND code = 'admin' AND EXISTS (SELECT 1 FROM roles WHERE level = 'system' AND require_2fa);
UPDATE users SET role_id = (SELECT id FROM roles WHERE code = 'admin') WHERE is_super_admin;

UPDATE users SET role_id = (SELECT id FROM roles WHERE code = 'operator')
WHERE role_id IN (SELECT id FROM roles WHERE is_system AND code = 'leader');
DELETE FROM roles WHERE is_system AND (code = 'leader' OR level = 'system');

-- data_health.* of operator, and what admin lost, do not come back: they cannot be told apart from what an admin
-- removed on purpose, and a Super Admin can grant them again.
UPDATE roles SET is_system = true WHERE code = 'viewer';
WITH viewer AS (
  INSERT INTO roles (code, name, description, is_system)
  SELECT 'viewer', 'Viewer', 'Read dashboard, Campaign, Creative and Insight', true
  WHERE EXISTS (SELECT 1 FROM security_settings WHERE key = 'default_roles_seeded')
  ON CONFLICT (code) DO NOTHING
  RETURNING id
)
INSERT INTO role_permissions (role_id, permission)
SELECT viewer.id, p.permission
FROM viewer
CROSS JOIN unnest(ARRAY['overview.view', 'campaigns.view', 'creatives.view', 'insights.view']) AS p (permission);

ALTER TABLE roles
  DROP CONSTRAINT roles_system_level_is_system,
  DROP COLUMN level;

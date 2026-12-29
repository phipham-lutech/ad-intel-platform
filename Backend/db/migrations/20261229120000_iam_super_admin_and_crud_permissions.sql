-- migrate:up
-- ADR 0018. A Super Admin is a flag on the User, a deleted User is a kept row, and users.manage splits into CRUD keys.
ALTER TABLE users
  ADD COLUMN is_super_admin boolean NOT NULL DEFAULT false,
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid REFERENCES users (id),
  ALTER COLUMN role_id DROP NOT NULL,
  ADD CONSTRAINT users_role_required CHECK (role_id IS NOT NULL OR deleted_at IS NOT NULL),
  ADD CONSTRAINT users_deleted_is_inert CHECK (deleted_at IS NULL OR (status = 'disabled' AND NOT is_super_admin)),
  DROP CONSTRAINT users_email_key;

-- The email of a deleted User can be used again.
CREATE UNIQUE INDEX users_live_email_key ON users (email) WHERE deleted_at IS NULL;

INSERT INTO role_permissions (role_id, permission)
SELECT held.role_id, split.new_key
FROM role_permissions held
JOIN (VALUES
  ('users.view', 'roles.view'),
  ('users.manage', 'users.create'), ('users.manage', 'users.update'), ('users.manage', 'users.delete'),
  ('users.manage', 'roles.create'), ('users.manage', 'roles.update'), ('users.manage', 'roles.delete')
) AS split (old_key, new_key) ON split.old_key = held.permission
ON CONFLICT (role_id, permission) DO NOTHING;
DELETE FROM role_permissions WHERE permission = 'users.manage';

INSERT INTO user_permission_overrides (user_id, permission, effect, created_by, created_at)
SELECT held.user_id, split.new_key, held.effect, held.created_by, held.created_at
FROM user_permission_overrides held
JOIN (VALUES
  ('users.view', 'roles.view'),
  ('users.manage', 'users.create'), ('users.manage', 'users.update'), ('users.manage', 'users.delete'),
  ('users.manage', 'roles.create'), ('users.manage', 'roles.update'), ('users.manage', 'roles.delete')
) AS split (old_key, new_key) ON split.old_key = held.permission
ON CONFLICT (user_id, permission) DO NOTHING;
DELETE FROM user_permission_overrides WHERE permission = 'users.manage';

-- Exactly one User is raised, the oldest full admin, so nobody else gains access without a person deciding it.
UPDATE users SET is_super_admin = true, updated_at = now()
WHERE id = (
  SELECT u.id
  FROM users u
  JOIN roles r ON r.id = u.role_id
  WHERE r.is_system AND r.code = 'admin' AND u.status = 'active' AND u.all_apps
    AND NOT EXISTS (SELECT 1 FROM user_permission_overrides o WHERE o.user_id = u.id AND o.effect = 'revoke')
  ORDER BY u.created_at, u.id
  LIMIT 1
);

-- migrate:down
-- users.manage comes back only where all six keys were held: a narrower set must not widen on the way down.
INSERT INTO role_permissions (role_id, permission)
SELECT role_id, 'users.manage'
FROM role_permissions
WHERE permission IN ('users.create', 'users.update', 'users.delete', 'roles.create', 'roles.update', 'roles.delete')
GROUP BY role_id
HAVING count(*) = 6
ON CONFLICT (role_id, permission) DO NOTHING;
DELETE FROM role_permissions
WHERE permission IN ('users.create', 'users.update', 'users.delete')
   OR permission IN ('roles.view', 'roles.create', 'roles.update', 'roles.delete');

INSERT INTO user_permission_overrides (user_id, permission, effect)
SELECT user_id, 'users.manage', CASE WHEN bool_or(effect = 'revoke') THEN 'revoke' ELSE 'grant' END
FROM user_permission_overrides
WHERE permission IN ('users.create', 'users.update', 'users.delete', 'roles.create', 'roles.update', 'roles.delete')
GROUP BY user_id
HAVING bool_or(effect = 'revoke') OR count(*) = 6
ON CONFLICT (user_id, permission) DO NOTHING;
DELETE FROM user_permission_overrides
WHERE permission IN ('users.create', 'users.update', 'users.delete')
   OR permission IN ('roles.view', 'roles.create', 'roles.update', 'roles.delete');

UPDATE users SET email = 'deleted-' || id::text || '-' || email WHERE deleted_at IS NOT NULL;
UPDATE users SET role_id = (SELECT id FROM roles ORDER BY (code = 'viewer') DESC, created_at LIMIT 1)
WHERE role_id IS NULL;

DROP INDEX users_live_email_key;
ALTER TABLE users
  DROP CONSTRAINT users_deleted_is_inert,
  DROP CONSTRAINT users_role_required,
  ALTER COLUMN role_id SET NOT NULL,
  ADD CONSTRAINT users_email_key UNIQUE (email),
  DROP COLUMN deleted_by,
  DROP COLUMN deleted_at,
  DROP COLUMN is_super_admin;

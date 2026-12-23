-- migrate:up
-- data_health.run_backfill joined the catalog after the default roles were seeded, and the seeder never touches a role
-- again, so existing admin and operator roles miss it and "sync now" answers PERMISSION_DENIED. Only roles that still
-- hold data_health.release_hold get it: an empty role is left for the seeder, a narrowed one stays narrowed.
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, 'data_health.run_backfill'
FROM roles r
JOIN role_permissions held ON held.role_id = r.id AND held.permission = 'data_health.release_hold'
WHERE r.is_system AND r.code IN ('admin', 'operator')
ON CONFLICT (role_id, permission) DO NOTHING;

-- migrate:down
-- Kept on purpose: a grant made here cannot be told from one an admin made in Roles.
SELECT 1;

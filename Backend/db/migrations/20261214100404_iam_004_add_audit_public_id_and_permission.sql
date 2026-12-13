-- migrate:up
ALTER TABLE audit_log
  ADD COLUMN public_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN permission text;

COMMENT ON COLUMN audit_log.public_id IS
  'Stable id exposed by GET /audit. The bigint id stays internal and drives paging.';
COMMENT ON COLUMN audit_log.permission IS
  'Permission (feature.action) the route required; NULL when the route declared none.';

CREATE UNIQUE INDEX audit_log_public_id_key ON audit_log (public_id);

-- migrate:down
DROP INDEX audit_log_public_id_key;

ALTER TABLE audit_log
  DROP COLUMN permission,
  DROP COLUMN public_id;

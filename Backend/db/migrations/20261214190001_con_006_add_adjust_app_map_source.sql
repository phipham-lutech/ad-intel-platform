-- migrate:up
ALTER TABLE adjust_app_map
  ADD COLUMN source text NOT NULL DEFAULT 'manual' CHECK (source IN ('auto', 'manual'));

COMMENT ON COLUMN adjust_app_map.source IS
  'auto: matched by Store ID and OS from the Adjust app list; manual: set by an admin, never replaced by a match.';

-- migrate:down
ALTER TABLE adjust_app_map DROP COLUMN source;

-- migrate:up
-- The daily Cost Export also gives the bundle ID of an iOS App, whose store_id is the App Store number. Android needs no
-- second identifier: its store_id is the package name.
ALTER TABLE apps
  ADD COLUMN bundle_id text,
  ADD CONSTRAINT apps_bundle_id_check CHECK (bundle_id IS NULL OR (os = 'ios' AND bundle_id ~ '^[A-Za-z0-9.-]+$'));

CREATE UNIQUE INDEX apps_bundle_id_key ON apps (bundle_id) WHERE bundle_id IS NOT NULL;

COMMENT ON COLUMN apps.bundle_id IS
  'iOS bundle ID (com.x.y) of the App whose App Store number is store_id. Filled by the workers from Apple, then from '
  'Adjust; NULL until one of them knows it. Always NULL on Android.';
COMMENT ON TABLE export_call_log IS
  'Call history of GET /api/export/cost and /api/export/cost/daily. Kept 13 months (retention job not yet written).';

-- migrate:down
COMMENT ON TABLE export_call_log IS
  'Call history of GET /api/export/cost. Kept 13 months (retention job not yet written).';
DROP INDEX IF EXISTS apps_bundle_id_key;
ALTER TABLE apps
  DROP CONSTRAINT IF EXISTS apps_bundle_id_check,
  DROP COLUMN IF EXISTS bundle_id;

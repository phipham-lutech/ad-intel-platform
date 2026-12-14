-- migrate:up
ALTER TABLE apps RENAME COLUMN bundle_id TO store_id;
ALTER TABLE apps RENAME CONSTRAINT apps_bundle_id_check TO apps_store_id_check;
ALTER TABLE apps RENAME CONSTRAINT apps_bundle_id_os_key TO apps_store_id_os_key;
COMMENT ON COLUMN apps.store_id IS
  'Store ID: the Google Play package on Android, the App Store number on iOS. Unique together with os.';

-- migrate:down
COMMENT ON COLUMN apps.store_id IS NULL;
ALTER TABLE apps RENAME CONSTRAINT apps_store_id_os_key TO apps_bundle_id_os_key;
ALTER TABLE apps RENAME CONSTRAINT apps_store_id_check TO apps_bundle_id_check;
ALTER TABLE apps RENAME COLUMN store_id TO bundle_id;

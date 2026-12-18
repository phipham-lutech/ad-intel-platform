-- migrate:up
-- A naming row may now come from a name token read without any Naming Convention (aspect_ratio from "9x16" in the Ad
-- name); such a row has no convention version. Only naming rows may carry a version.
ALTER TABLE creative_attributes
  DROP CONSTRAINT creative_attributes_naming_version,
  ADD CONSTRAINT creative_attributes_naming_version CHECK (source = 'naming' OR naming_version_id IS NULL);

COMMENT ON COLUMN creative_attributes.naming_version_id IS
  'Naming Convention version that produced a naming row. NULL on a naming row read from a name token without a '
  'convention (aspect_ratio, confidence 0.95); an active convention that matches the name replaces that row.';

-- migrate:down
DELETE FROM creative_attributes WHERE source = 'naming' AND naming_version_id IS NULL;

COMMENT ON COLUMN creative_attributes.naming_version_id IS NULL;

ALTER TABLE creative_attributes
  DROP CONSTRAINT creative_attributes_naming_version,
  ADD CONSTRAINT creative_attributes_naming_version CHECK ((source = 'naming') = (naming_version_id IS NOT NULL));

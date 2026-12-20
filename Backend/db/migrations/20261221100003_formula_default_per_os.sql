-- migrate:up
-- A Formula Version with no App is the default of an OS: every App of that OS without a version of its own evaluates
-- under it. Operators start there and add a version for one App when it needs different weights or Gates.
ALTER TABLE formula_versions ALTER COLUMN app_id DROP NOT NULL;

DROP INDEX formula_versions_one_active_idx;
CREATE UNIQUE INDEX formula_versions_one_active_idx ON formula_versions (app_id, os)
  WHERE status = 'active' AND app_id IS NOT NULL;
CREATE UNIQUE INDEX formula_versions_one_active_default_idx ON formula_versions (os)
  WHERE status = 'active' AND app_id IS NULL;

-- migrate:down
DROP INDEX formula_versions_one_active_default_idx;
DROP INDEX formula_versions_one_active_idx;
CREATE UNIQUE INDEX formula_versions_one_active_idx ON formula_versions (app_id, os) WHERE status = 'active';
ALTER TABLE formula_versions ALTER COLUMN app_id SET NOT NULL;

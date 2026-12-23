-- migrate:up
-- A reconciliation pass that throws is written too, as status 'failed' with a short error, so Data Health can tell a
-- failed pass from a clean one. Rows written before this column existed were clean runs and become 'ok'.
ALTER TABLE reconciliation_runs
  ADD COLUMN status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'failed')),
  ADD COLUMN error text NULL;

COMMENT ON COLUMN reconciliation_runs.error IS
  'Short error of a failed pass (message cut to 500 characters, tokens scrubbed). NULL for an ok pass.';

-- migrate:down
ALTER TABLE reconciliation_runs DROP COLUMN error, DROP COLUMN status;

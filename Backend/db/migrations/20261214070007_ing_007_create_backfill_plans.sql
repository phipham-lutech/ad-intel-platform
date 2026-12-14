-- migrate:up
CREATE TABLE backfill_plans (
  ad_account_id uuid PRIMARY KEY REFERENCES ad_accounts (id),
  window_from date NOT NULL,
  window_to date NOT NULL,
  planned_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT backfill_plans_window_check CHECK (window_from <= window_to)
);

COMMENT ON TABLE backfill_plans IS
  'One row per Ad Account whose 90 day backfill (spec 7.5b) was planned. The planner inserts it in the same transaction '
  'that seeds the pending ingestion_watermarks rows of the window, so a plan exists only together with its seeds. '
  'The window sits just before the Stabilization tier. completed_at is set once no delivery watermark of the window is '
  'pending or gap_retrying any more; a revoked credential leaves the plan open and the pending rows untouched.';
COMMENT ON COLUMN backfill_plans.window_from IS 'Oldest Reporting Date of the backfill.';
COMMENT ON COLUMN backfill_plans.window_to IS 'Newest Reporting Date of the backfill, the day before the Gap window.';

CREATE INDEX backfill_plans_open_idx ON backfill_plans (planned_at) WHERE completed_at IS NULL;

-- migrate:down
DROP TABLE backfill_plans;

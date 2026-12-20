-- migrate:up
-- One row per reconciliation run: the window it re-pulled, what it compared and what it changed. A run that skipped
-- accounts because their source failed says so here, so a quiet day is never mistaken for a clean one.
CREATE TABLE reconciliation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  window_from date NOT NULL,
  window_to date NOT NULL,
  compared integer NOT NULL CHECK (compared >= 0),
  changed integer NOT NULL CHECK (changed >= 0),
  skipped integer NOT NULL CHECK (skipped >= 0),
  max_delta numeric(20, 4) NOT NULL DEFAULT 0,
  finished_at timestamptz NOT NULL DEFAULT now(),
  CHECK (window_from <= window_to)
);

CREATE INDEX reconciliation_runs_finished_idx ON reconciliation_runs (finished_at DESC);

-- migrate:down
DROP TABLE IF EXISTS reconciliation_runs;

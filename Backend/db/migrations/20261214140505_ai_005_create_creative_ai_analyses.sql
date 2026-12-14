-- migrate:up
CREATE TABLE creative_ai_analyses (
  creative_id uuid PRIMARY KEY REFERENCES creatives (id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('analyzed', 'failed')),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  failure_reason text CHECK (failure_reason IS NULL OR failure_reason <> ''),
  ai_run_id uuid REFERENCES ai_runs (id) ON DELETE SET NULL,
  prompt_version text CHECK (prompt_version IS NULL OR prompt_version <> ''),
  applied_count integer NOT NULL DEFAULT 0 CHECK (applied_count >= 0),
  queued_count integer NOT NULL DEFAULT 0 CHECK (queued_count >= 0),
  discarded_count integer NOT NULL DEFAULT 0 CHECK (discarded_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT creative_ai_analyses_failed_has_reason CHECK ((status = 'failed') = (failure_reason IS NOT NULL))
);

COMMENT ON TABLE creative_ai_analyses IS
  'One row per Creative Identity the ai-attributes job has looked at (FR-AI-03). status = analyzed means the model ran '
  'once and the job never calls it again for that Creative, even when every value was dropped for low confidence. '
  'status = failed keeps the attempt count so a broken thumbnail or provider outage is retried a bounded number of times.';

CREATE INDEX creative_ai_analyses_ai_run_id_idx ON creative_ai_analyses (ai_run_id) WHERE ai_run_id IS NOT NULL;

-- migrate:down
DROP TABLE creative_ai_analyses;

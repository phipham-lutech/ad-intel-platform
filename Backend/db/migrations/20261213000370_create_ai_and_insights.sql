-- migrate:up
CREATE TABLE ai_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose text NOT NULL CHECK (purpose IN ('EVALUATION_EXPLAIN', 'INSIGHT_DRAFT', 'CREATIVE_ATTRIBUTES')),
  provider text NOT NULL CHECK (provider <> ''),
  model text NOT NULL CHECK (model <> ''),
  prompt_version text NOT NULL CHECK (prompt_version <> ''),
  evidence_pack_hash text,
  input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cost_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  latency_ms integer CHECK (latency_ms >= 0),
  verifier_result text NOT NULL DEFAULT 'not_applicable'
    CHECK (verifier_result IN ('passed', 'rejected', 'not_applicable')),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ai_runs_purpose_created_at_idx ON ai_runs (purpose, created_at DESC);
CREATE INDEX ai_runs_prompt_version_idx ON ai_runs (prompt_version);

CREATE TABLE insights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'retired')),
  scope jsonb NOT NULL DEFAULT '{}'::jsonb,
  statement_code text NOT NULL CHECK (statement_code <> ''),
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  ai_text_vi text,
  created_by_run uuid REFERENCES ai_runs (id),
  reviewed_by uuid REFERENCES users (id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insights_confirmed_has_reviewer
    CHECK (status <> 'confirmed' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);

CREATE INDEX insights_status_idx ON insights (status);
CREATE INDEX insights_created_by_run_idx ON insights (created_by_run);
CREATE INDEX insights_reviewed_by_idx ON insights (reviewed_by);

CREATE TABLE recommendations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evaluation_id uuid NOT NULL REFERENCES evaluations (id),
  ai_run_id uuid NOT NULL REFERENCES ai_runs (id),
  verdict text NOT NULL CHECK (verdict IN ('scale', 'hold', 'cut', 'refresh_creative', 'insufficient_evidence')),
  claims jsonb NOT NULL DEFAULT '[]'::jsonb,
  counter_evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'shown' CHECK (status IN ('shown', 'accepted', 'rejected')),
  decided_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recommendations_decided_by_status CHECK ((status = 'shown') = (decided_by IS NULL))
);

CREATE INDEX recommendations_evaluation_id_idx ON recommendations (evaluation_id);
CREATE INDEX recommendations_ai_run_id_idx ON recommendations (ai_run_id);
CREATE INDEX recommendations_decided_by_idx ON recommendations (decided_by) WHERE decided_by IS NOT NULL;

CREATE TABLE ai_budgets (
  purpose text PRIMARY KEY CHECK (purpose IN ('EVALUATION_EXPLAIN', 'INSIGHT_DRAFT', 'CREATIVE_ATTRIBUTES')),
  daily_usd_limit numeric(12, 4) NOT NULL CHECK (daily_usd_limit >= 0)
);

-- migrate:down
DROP TABLE ai_budgets;
DROP TABLE recommendations;
DROP TABLE insights;
DROP TABLE ai_runs;

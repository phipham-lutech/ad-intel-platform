-- migrate:up
ALTER TABLE creative_ai_analyses
  DROP CONSTRAINT creative_ai_analyses_status_check,
  DROP CONSTRAINT creative_ai_analyses_attempts_check,
  DROP CONSTRAINT creative_ai_analyses_failed_has_reason,
  ADD COLUMN claim_id uuid,
  ADD COLUMN lease_until timestamptz,
  ALTER COLUMN attempts SET DEFAULT 0,
  ADD CONSTRAINT creative_ai_analyses_status_check CHECK (status IN ('analyzed', 'failed', 'in_progress')),
  ADD CONSTRAINT creative_ai_analyses_attempts_check CHECK (attempts >= 0),
  ADD CONSTRAINT creative_ai_analyses_failed_has_reason CHECK (status <> 'failed' OR failure_reason IS NOT NULL),
  ADD CONSTRAINT creative_ai_analyses_analyzed_has_no_reason CHECK (status <> 'analyzed' OR failure_reason IS NULL),
  ADD CONSTRAINT creative_ai_analyses_claim_has_lease
    CHECK ((status = 'in_progress') = (claim_id IS NOT NULL AND lease_until IS NOT NULL));

CREATE UNIQUE INDEX creative_ai_analyses_claim_id_key ON creative_ai_analyses (claim_id) WHERE claim_id IS NOT NULL;

COMMENT ON TABLE creative_ai_analyses IS
  'One row per Creative Identity the ai-attributes job has looked at (FR-AI-03). status = analyzed means the model '
  'ran once and the job never calls it again for that Creative, even when every value was dropped for low '
  'confidence. status = in_progress is a lease (claim_id, lease_until) taken before the provider call, so overlapping '
  'runs never pay twice for one Creative; an expired lease can be taken over. status = failed keeps the last reason. '
  'attempts counts only Creative-specific failures (thumbnail, invalid model output) and caps the retries; a '
  'provider-wide outage (AI_UNAVAILABLE) is retried without a cap.';

COMMENT ON COLUMN creative_ai_analyses.attempts IS
  'Creative-specific failures so far; AI_UNAVAILABLE does not count.';

-- migrate:down
DELETE FROM creative_ai_analyses WHERE status = 'in_progress' AND failure_reason IS NULL;
UPDATE creative_ai_analyses SET status = 'failed', claim_id = NULL, lease_until = NULL WHERE status = 'in_progress';
UPDATE creative_ai_analyses SET attempts = 1 WHERE attempts = 0;

DROP INDEX creative_ai_analyses_claim_id_key;

ALTER TABLE creative_ai_analyses
  DROP CONSTRAINT creative_ai_analyses_claim_has_lease,
  DROP CONSTRAINT creative_ai_analyses_analyzed_has_no_reason,
  DROP CONSTRAINT creative_ai_analyses_failed_has_reason,
  DROP CONSTRAINT creative_ai_analyses_attempts_check,
  DROP CONSTRAINT creative_ai_analyses_status_check,
  DROP COLUMN lease_until,
  DROP COLUMN claim_id,
  ALTER COLUMN attempts SET DEFAULT 1,
  ADD CONSTRAINT creative_ai_analyses_status_check CHECK (status IN ('analyzed', 'failed')),
  ADD CONSTRAINT creative_ai_analyses_attempts_check CHECK (attempts >= 1),
  ADD CONSTRAINT creative_ai_analyses_failed_has_reason CHECK ((status = 'failed') = (failure_reason IS NOT NULL));

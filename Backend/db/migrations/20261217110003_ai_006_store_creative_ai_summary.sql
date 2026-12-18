-- migrate:up
ALTER TABLE creative_ai_analyses
  ADD COLUMN summary text CHECK (summary IS NULL OR summary <> '');

COMMENT ON COLUMN creative_ai_analyses.summary IS
  'At most two Vietnamese sentences the model wrote about what the creative shows (summary_vi, prompt attrs-v2).';

COMMENT ON TABLE creative_ai_analyses IS
  'One row per Creative Identity the ai-attributes job has looked at (FR-AI-03). status = analyzed means the model '
  'ran for prompt_version; the job asks again only once a newer prompt version ships and the Creative still lacks a '
  'trusted value for some Attribute, so each Creative is analyzed at most once per prompt version. status = '
  'in_progress is a lease (claim_id, lease_until) taken before the provider call, so overlapping runs never pay twice '
  'for one Creative; an expired lease can be taken over. status = failed keeps the last reason. attempts counts only '
  'Creative-specific failures (thumbnail, invalid model output) and caps the retries; a provider-wide outage '
  '(AI_UNAVAILABLE) is retried without a cap.';

-- migrate:down
COMMENT ON TABLE creative_ai_analyses IS
  'One row per Creative Identity the ai-attributes job has looked at (FR-AI-03). status = analyzed means the model '
  'ran once and the job never calls it again for that Creative, even when every value was dropped for low '
  'confidence. status = in_progress is a lease (claim_id, lease_until) taken before the provider call, so overlapping '
  'runs never pay twice for one Creative; an expired lease can be taken over. status = failed keeps the last reason. '
  'attempts counts only Creative-specific failures (thumbnail, invalid model output) and caps the retries; a '
  'provider-wide outage (AI_UNAVAILABLE) is retried without a cap.';

ALTER TABLE creative_ai_analyses DROP COLUMN summary;

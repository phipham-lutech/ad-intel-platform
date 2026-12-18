-- migrate:up
-- Every ai value written before prompt attrs-v3 was read from one still thumbnail (prompts attrs-v1 and attrs-v2).
-- They get basis = thumbnail and the same 0.5 cap as new thumbnail values, so no thumbnail guess stays trusted
-- (confidence >= 0.9 is what Lift, Attribute performance and the ai-attributes candidate rule trust). The original
-- confidence is not kept: the Creative is analyzed again, from its video facts once they are ready.
UPDATE creative_attributes
   SET basis = 'thumbnail', confidence = LEAST(confidence, 0.5), updated_at = now()
 WHERE source = 'ai' AND basis IS NULL;

COMMENT ON TABLE creative_ai_analyses IS
  'One row per Creative Identity the ai-attributes job has looked at (FR-AI-03). status = analyzed means the model '
  'ran for prompt_version. The version depends on what the Creative has: attrs-v3 for ready video facts, '
  'attrs-v3-thumbnail for a thumbnail only. The job asks again only when the version for the Creative differs from the '
  'stored one (a newer prompt, or video facts that became ready after a thumbnail analysis) and the Creative still '
  'lacks a trusted value for some Attribute, so each Creative is analyzed at most once per prompt version; ai_run_id is '
  'NULL when every asked Attribute was measured from the facts and no model was called. status = in_progress is a '
  'lease (claim_id, lease_until) taken before the provider call, so overlapping runs never pay twice for one Creative; '
  'an expired lease can be taken over. status = failed keeps the last reason. attempts counts only Creative-specific '
  'failures (thumbnail, invalid video facts, invalid model output) and caps the retries; a provider-wide outage '
  '(AI_UNAVAILABLE) is retried without a cap, and a thumbnail failure is retried as soon as video facts are ready.';

-- migrate:down
-- The capped confidences are not restored: the values before the cap are gone.
COMMENT ON TABLE creative_ai_analyses IS
  'One row per Creative Identity the ai-attributes job has looked at (FR-AI-03). status = analyzed means the model '
  'ran for prompt_version; the job asks again only once a newer prompt version ships and the Creative still lacks a '
  'trusted value for some Attribute, so each Creative is analyzed at most once per prompt version. status = '
  'in_progress is a lease (claim_id, lease_until) taken before the provider call, so overlapping runs never pay twice '
  'for one Creative; an expired lease can be taken over. status = failed keeps the last reason. attempts counts only '
  'Creative-specific failures (thumbnail, invalid model output) and caps the retries; a provider-wide outage '
  '(AI_UNAVAILABLE) is retried without a cap.';

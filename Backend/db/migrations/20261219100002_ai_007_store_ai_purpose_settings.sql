-- migrate:up
CREATE TABLE ai_purpose_settings (
  purpose text PRIMARY KEY CHECK (purpose IN ('EVALUATION_EXPLAIN', 'INSIGHT_DRAFT', 'CREATIVE_ATTRIBUTES')),
  provider text NOT NULL CHECK (provider IN ('gemini', 'openai', 'anthropic')),
  model text NOT NULL CHECK (model ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  effort text CHECK (effort IN ('low', 'medium', 'high', 'xhigh', 'max')),
  fallback_provider text CHECK (fallback_provider IN ('gemini', 'openai', 'anthropic')),
  fallback_model text CHECK (fallback_model ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_purpose_settings_fallback_complete CHECK ((fallback_provider IS NULL) = (fallback_model IS NULL)),
  CONSTRAINT ai_purpose_settings_fallback_differs
    CHECK (fallback_provider IS NULL OR (fallback_provider, fallback_model) <> (provider, model)),
  CONSTRAINT ai_purpose_settings_effort_needs_anthropic
    CHECK (effort IS NULL OR provider = 'anthropic' OR fallback_provider IS NOT DISTINCT FROM 'anthropic')
);

CREATE INDEX ai_purpose_settings_updated_by_idx ON ai_purpose_settings (updated_by) WHERE updated_by IS NOT NULL;

COMMENT ON TABLE ai_purpose_settings IS
  'Model chosen in Settings for an AI purpose (ADR 0015). A purpose without a row uses the built-in routing; a row '
  'whose provider has no active credential (and no env key) is skipped by the gateway until one exists. The API and '
  'the workers re-read it at most once a minute. Prompt version and max tokens stay fixed by the code.';
COMMENT ON COLUMN ai_purpose_settings.effort IS
  'Anthropic output_config.effort, used for whichever of provider and fallback is anthropic; Gemini and OpenAI keep '
  'their low temperature. NULL leaves the model default.';

-- LLM provider keys live in credentials like the platform tokens, so the trigger of con_002 admits them too.
CREATE OR REPLACE FUNCTION credentials_check_platform_code() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.platform_code IN ('adjust', 'ads_management', 'anthropic', 'gemini', 'openai')
     OR EXISTS (SELECT 1 FROM ad_platforms WHERE code = NEW.platform_code) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'credentials.platform_code % is not an Ad Platform, an MMP, Ads Management or an LLM provider',
    NEW.platform_code
    USING ERRCODE = '23503';
END;
$$;

-- migrate:down
DELETE FROM credentials WHERE platform_code IN ('anthropic', 'gemini', 'openai');

CREATE OR REPLACE FUNCTION credentials_check_platform_code() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.platform_code IN ('adjust', 'ads_management')
     OR EXISTS (SELECT 1 FROM ad_platforms WHERE code = NEW.platform_code) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'credentials.platform_code % is not an Ad Platform, adjust or ads_management', NEW.platform_code
    USING ERRCODE = '23503';
END;
$$;

DROP TABLE ai_purpose_settings;

-- migrate:up
-- Adds gemini_gateway: Gemini served through a gateway URL (GEMINI_BASE_URL) with its own key. Only widens the
-- provider lists; existing rows keep their values.
ALTER TABLE llm_keys DROP CONSTRAINT llm_keys_provider_check;
ALTER TABLE llm_keys ADD CONSTRAINT llm_keys_provider_check
  CHECK (provider IN ('gemini', 'gemini_gateway', 'openai', 'anthropic'));

ALTER TABLE llm_key_attempts DROP CONSTRAINT llm_key_attempts_provider_check;
ALTER TABLE llm_key_attempts ADD CONSTRAINT llm_key_attempts_provider_check
  CHECK (provider IN ('gemini', 'gemini_gateway', 'openai', 'anthropic'));

ALTER TABLE ai_purpose_settings DROP CONSTRAINT ai_purpose_settings_provider_check;
ALTER TABLE ai_purpose_settings ADD CONSTRAINT ai_purpose_settings_provider_check
  CHECK (provider IN ('gemini', 'gemini_gateway', 'openai', 'anthropic'));

ALTER TABLE ai_purpose_settings DROP CONSTRAINT ai_purpose_settings_fallback_provider_check;
ALTER TABLE ai_purpose_settings ADD CONSTRAINT ai_purpose_settings_fallback_provider_check
  CHECK (fallback_provider IN ('gemini', 'gemini_gateway', 'openai', 'anthropic'));

-- migrate:down
-- Fails while any row still uses gemini_gateway. Remove those keys or settings first.
ALTER TABLE ai_purpose_settings DROP CONSTRAINT ai_purpose_settings_fallback_provider_check;
ALTER TABLE ai_purpose_settings ADD CONSTRAINT ai_purpose_settings_fallback_provider_check
  CHECK (fallback_provider IN ('gemini', 'openai', 'anthropic'));

ALTER TABLE ai_purpose_settings DROP CONSTRAINT ai_purpose_settings_provider_check;
ALTER TABLE ai_purpose_settings ADD CONSTRAINT ai_purpose_settings_provider_check
  CHECK (provider IN ('gemini', 'openai', 'anthropic'));

ALTER TABLE llm_key_attempts DROP CONSTRAINT llm_key_attempts_provider_check;
ALTER TABLE llm_key_attempts ADD CONSTRAINT llm_key_attempts_provider_check
  CHECK (provider IN ('gemini', 'openai', 'anthropic'));

ALTER TABLE llm_keys DROP CONSTRAINT llm_keys_provider_check;
ALTER TABLE llm_keys ADD CONSTRAINT llm_keys_provider_check
  CHECK (provider IN ('gemini', 'openai', 'anthropic'));

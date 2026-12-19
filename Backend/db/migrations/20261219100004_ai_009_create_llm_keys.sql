-- migrate:up
-- Kho key AI nhiều khoá cho mỗi provider (ADR 0016). Bảng này chỉ tạo schema; việc sao chép khoá cũ từ
-- credentials làm ở tầng ứng dụng vì secret_enc đã mã hoá, SQL không đọc được cấu hình Claude bên trong.
CREATE TABLE llm_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('gemini', 'openai', 'anthropic')),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 100),
  -- Cùng định dạng với credentials.secret_enc. Với Claude là JSON gồm base_url, auth token, custom headers.
  secret_enc text NOT NULL,
  key_last4 text NOT NULL,
  model text NOT NULL CHECK (model ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'cooling', 'error')),
  cooldown_until timestamptz,
  last_error_code text CHECK (
    last_error_code IN ('invalid_key', 'quota_minute', 'quota_day', 'model_unavailable', 'transient', 'decrypt_failed', 'test_failed')
  ),
  last_tested_at timestamptz,
  rpm_limit integer NOT NULL CHECK (rpm_limit > 0),
  tpm_limit integer NOT NULL CHECK (tpm_limit > 0),
  rpd_limit integer NOT NULL CHECK (rpd_limit > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT llm_keys_provider_label_key UNIQUE (provider, label),
  CONSTRAINT llm_keys_cooldown_only_when_cooling CHECK ((status = 'cooling') = (cooldown_until IS NOT NULL))
);

CREATE TABLE llm_key_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Không FK: giữ lịch sử khi khoá bị xoá.
  llm_key_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('gemini', 'openai', 'anthropic')),
  model text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('EVALUATION_EXPLAIN', 'INSIGHT_DRAFT', 'CREATIVE_ATTRIBUTES')),
  -- 'pending' được ghi trước khi gọi provider để lượt đồng thời thấy khoá đang bận (spec mục 5.1).
  outcome text NOT NULL CHECK (
    outcome IN ('pending', 'ok', 'quota_minute', 'quota_day', 'invalid_key', 'transient', 'error')
  ),
  tokens integer NOT NULL DEFAULT 0 CHECK (tokens >= 0),
  latency_ms integer NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  attempt_no smallint NOT NULL CHECK (attempt_no >= 1),
  run_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX llm_key_attempts_key_created_idx ON llm_key_attempts (llm_key_id, created_at);

-- migrate:down
DROP TABLE llm_key_attempts;
DROP TABLE llm_keys;

-- migrate:up
CREATE TABLE evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  eval_date date NOT NULL,
  level text NOT NULL CHECK (level IN ('campaign', 'creative')),
  subject_id uuid NOT NULL,
  app_id uuid NOT NULL REFERENCES apps (id),
  os text NOT NULL CHECK (os IN ('android', 'ios')),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  cohort_age text NOT NULL CHECK (cohort_age IN ('d0', 'd1', 'd3', 'd7', 'd14', 'd30')),
  formula_version_id uuid NOT NULL REFERENCES formula_versions (id),
  peer_group_key text NOT NULL CHECK (peer_group_key <> ''),
  peer_size integer NOT NULL CHECK (peer_size >= 0),
  component_scores jsonb NOT NULL DEFAULT '{}'::jsonb,
  score numeric(5, 2) CHECK (score >= 0 AND score <= 100),
  gates jsonb NOT NULL DEFAULT '{}'::jsonb,
  label text NOT NULL CHECK (label IN ('learning', 'candidate', 'winner', 'underperform', 'fatigued')),
  data_trust numeric(5, 2) CHECK (data_trust >= 0 AND data_trust <= 100),
  platform_only boolean NOT NULL DEFAULT false,
  inputs_hash text NOT NULL CHECK (inputs_hash <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT evaluations_unit_key UNIQUE (eval_date, level, subject_id, app_id, os, platform_code),
  CONSTRAINT evaluations_small_peer_group CHECK (peer_size >= 5 OR (score IS NULL AND label = 'learning')),
  CONSTRAINT evaluations_platform_only_creative CHECK (NOT platform_only OR level = 'creative'),
  CONSTRAINT evaluations_platform_only_label_cap
    CHECK (NOT platform_only OR label IN ('learning', 'candidate', 'underperform'))
);

COMMENT ON COLUMN evaluations.subject_id IS
  'campaigns.id when level = campaign, creatives.id when level = creative. No foreign key (target depends on level).';
COMMENT ON COLUMN evaluations.platform_only IS
  'Creative level without Adjust creative match: label is capped at candidate.';
COMMENT ON COLUMN evaluations.score IS 'NULL when the peer group has fewer than 5 members.';

CREATE INDEX evaluations_app_os_date_idx ON evaluations (app_id, os, eval_date DESC);
CREATE INDEX evaluations_subject_idx ON evaluations (subject_id, eval_date DESC);
CREATE INDEX evaluations_formula_version_id_idx ON evaluations (formula_version_id);
CREATE INDEX evaluations_platform_code_idx ON evaluations (platform_code);
CREATE INDEX evaluations_level_label_date_idx ON evaluations (level, label, eval_date DESC);

CREATE TABLE label_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  level text NOT NULL CHECK (level IN ('campaign', 'creative')),
  subject_id uuid NOT NULL,
  app_id uuid NOT NULL REFERENCES apps (id),
  os text NOT NULL CHECK (os IN ('android', 'ios')),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  from_label text CHECK (from_label IN ('learning', 'candidate', 'winner', 'underperform', 'fatigued')),
  to_label text NOT NULL CHECK (to_label IN ('learning', 'candidate', 'winner', 'underperform', 'fatigued')),
  changed_on date NOT NULL,
  reason jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT label_history_unit_day_key UNIQUE (level, subject_id, app_id, os, platform_code, changed_on),
  CONSTRAINT label_history_label_changed CHECK (from_label IS DISTINCT FROM to_label)
);

COMMENT ON COLUMN label_history.from_label IS 'NULL for the first label ever assigned to the subject.';

CREATE INDEX label_history_subject_idx ON label_history (subject_id, changed_on DESC);
CREATE INDEX label_history_app_id_idx ON label_history (app_id);
CREATE INDEX label_history_platform_code_idx ON label_history (platform_code);

-- migrate:down
DROP TABLE label_history;
DROP TABLE evaluations;

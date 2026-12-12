-- migrate:up
CREATE TABLE lift_results (
  computed_on date NOT NULL,
  basis text NOT NULL CHECK (basis IN ('mmp', 'platform_only')),
  app_id uuid NOT NULL REFERENCES apps (id),
  os text NOT NULL CHECK (os IN ('android', 'ios')),
  platform_code text NOT NULL REFERENCES ad_platforms (code),
  cohort_age text NOT NULL CHECK (cohort_age IN ('d0', 'd1', 'd3', 'd7', 'd14', 'd30')),
  attribute text NOT NULL CHECK (attribute IN (
    'format', 'concept', 'hook_type', 'hook_seconds', 'opening_visual', 'pace_bucket', 'cta', 'aspect_ratio',
    'audience', 'proof'
  )),
  value text NOT NULL CHECK (value <> ''),
  with_n integer NOT NULL CHECK (with_n >= 0),
  without_n integer NOT NULL CHECK (without_n >= 0),
  win_rate_with numeric(6, 5) NOT NULL CHECK (win_rate_with >= 0 AND win_rate_with <= 1),
  win_rate_without numeric(6, 5) NOT NULL CHECK (win_rate_without >= 0 AND win_rate_without <= 1),
  lift numeric(12, 6) CHECK (lift >= 0),
  ci_low numeric(12, 6) CHECK (ci_low >= 0),
  ci_high numeric(12, 6) CHECK (ci_high >= 0),
  PRIMARY KEY (computed_on, basis, app_id, os, platform_code, cohort_age, attribute, value),
  CONSTRAINT lift_results_ci_ordered CHECK (ci_low IS NULL OR ci_high IS NULL OR ci_low <= ci_high)
);

COMMENT ON COLUMN lift_results.basis IS
  'mmp: winners from Adjust-based Evaluations. platform_only: candidate platform-only counted as win. Never mixed.';
COMMENT ON COLUMN lift_results.lift IS 'NULL when win_rate_without is 0.';

CREATE INDEX lift_results_app_os_computed_idx ON lift_results (app_id, os, computed_on DESC);
CREATE INDEX lift_results_platform_code_idx ON lift_results (platform_code);
CREATE INDEX lift_results_attribute_value_idx ON lift_results (attribute, value);

-- migrate:down
DROP TABLE lift_results;

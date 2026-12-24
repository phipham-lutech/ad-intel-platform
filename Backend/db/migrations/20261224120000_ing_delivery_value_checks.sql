-- migrate:up
-- The last comparison of one Ad Account day with the totals its Ad Platform reports. The worker rewrites the row on
-- every check, so it says whether the stored numbers were right the last time somebody looked, not a history.
CREATE TABLE delivery_value_checks (
  ad_account_id uuid NOT NULL REFERENCES ad_accounts (id) ON DELETE CASCADE,
  reporting_date date NOT NULL,
  checked_at timestamptz NOT NULL,
  mismatched text[] NOT NULL DEFAULT '{}' CHECK (mismatched <@ ARRAY['spend', 'impressions', 'clicks']),
  platform_totals jsonb NOT NULL,
  stored_totals jsonb NOT NULL,
  repairs integer NOT NULL DEFAULT 0 CHECK (repairs >= 0),
  repaired_at timestamptz,
  PRIMARY KEY (ad_account_id, reporting_date)
);

COMMENT ON TABLE delivery_value_checks IS
  'Last comparison of the stored delivery of an Ad Account day with the account level totals of its Ad Platform.';
COMMENT ON COLUMN delivery_value_checks.mismatched IS 'Metrics that differ beyond the tolerance; empty when all agree.';
COMMENT ON COLUMN delivery_value_checks.repairs IS 'Forced pulls queued since the day last agreed.';

CREATE INDEX delivery_value_checks_mismatched_idx ON delivery_value_checks (reporting_date) WHERE mismatched <> '{}';

-- migrate:down
DROP TABLE IF EXISTS delivery_value_checks;

-- migrate:up
ALTER TABLE evaluations
  ADD COLUMN opportunity numeric(5, 2) CHECK (opportunity >= 0 AND opportunity <= 100);

COMMENT ON COLUMN evaluations.opportunity IS
  '0-100: 0.5 x score + 0.3 x headroom (100 minus the Spend percent rank in the peer group) + 0.2 x momentum (share of '
  'the last 3 days with ROAS not below the day before; 0 when fatigued). NULL when score is NULL.';

CREATE INDEX evaluations_opportunity_idx ON evaluations (level, eval_date DESC, opportunity DESC NULLS LAST);

-- migrate:down
DROP INDEX evaluations_opportunity_idx;
ALTER TABLE evaluations DROP COLUMN opportunity;

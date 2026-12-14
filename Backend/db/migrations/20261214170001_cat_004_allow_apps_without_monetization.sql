-- migrate:up
ALTER TABLE apps ALTER COLUMN monetization DROP NOT NULL;

COMMENT ON COLUMN apps.monetization IS
  'iaa, iap, sub or hybrid. NULL for an App discovered from a Campaign until an admin sets it; Evaluation skips it.';

-- migrate:down
-- Fails while a discovered App still has no monetization: set it or delete the App first, rather than guess one here.
ALTER TABLE apps ALTER COLUMN monetization SET NOT NULL;
COMMENT ON COLUMN apps.monetization IS NULL;

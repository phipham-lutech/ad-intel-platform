-- migrate:up
-- A credential in status error stops the pulls of its Ad Platform, so it opens a Data Health alert of its own.
ALTER TABLE data_health_alerts DROP CONSTRAINT data_health_alerts_kind_check;
ALTER TABLE data_health_alerts ADD CONSTRAINT data_health_alerts_kind_check
  CHECK (kind IN ('gap', 'anomaly', 'orphan_campaign', 'untracked_account', 'unmapped_campaign', 'enrichment_down',
                  'fx_provisional', 'app_mapping_conflict', 'credential_error'));

-- migrate:down
DELETE FROM data_health_alerts WHERE kind = 'credential_error';
ALTER TABLE data_health_alerts DROP CONSTRAINT data_health_alerts_kind_check;
ALTER TABLE data_health_alerts ADD CONSTRAINT data_health_alerts_kind_check
  CHECK (kind IN ('gap', 'anomaly', 'orphan_campaign', 'untracked_account', 'unmapped_campaign', 'enrichment_down',
                  'fx_provisional', 'app_mapping_conflict'));

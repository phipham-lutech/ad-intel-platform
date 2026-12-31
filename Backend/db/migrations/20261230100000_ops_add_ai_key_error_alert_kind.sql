-- migrate:up
-- When every enabled AI key of a provider is in status error, no AI call to it runs, so it opens a Data Health alert.
ALTER TABLE data_health_alerts DROP CONSTRAINT data_health_alerts_kind_check;
ALTER TABLE data_health_alerts ADD CONSTRAINT data_health_alerts_kind_check
  CHECK (kind IN ('gap', 'anomaly', 'orphan_campaign', 'untracked_account', 'unmapped_campaign', 'enrichment_down',
                  'fx_provisional', 'app_mapping_conflict', 'credential_error', 'ai_key_error'));

-- migrate:down
DELETE FROM data_health_alerts WHERE kind = 'ai_key_error';
ALTER TABLE data_health_alerts DROP CONSTRAINT data_health_alerts_kind_check;
ALTER TABLE data_health_alerts ADD CONSTRAINT data_health_alerts_kind_check
  CHECK (kind IN ('gap', 'anomaly', 'orphan_campaign', 'untracked_account', 'unmapped_campaign', 'enrichment_down',
                  'fx_provisional', 'app_mapping_conflict', 'credential_error'));

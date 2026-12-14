-- migrate:up
ALTER TABLE rollup_watermarks RENAME COLUMN name TO source_table;
ALTER TABLE rollup_watermarks RENAME CONSTRAINT rollup_watermarks_name_check TO rollup_watermarks_source_table_check;
COMMENT ON COLUMN rollup_watermarks.source_table IS 'Source table of the rollup, for example fact_delivery_hourly.';

-- migrate:down
ALTER TABLE rollup_watermarks RENAME CONSTRAINT rollup_watermarks_source_table_check TO rollup_watermarks_name_check;
ALTER TABLE rollup_watermarks RENAME COLUMN source_table TO name;
COMMENT ON COLUMN rollup_watermarks.name IS 'Source table of the rollup, for example fact_delivery_hourly.';

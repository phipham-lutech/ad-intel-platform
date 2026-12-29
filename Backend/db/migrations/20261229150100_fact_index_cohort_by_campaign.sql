-- migrate:up
-- The unique key starts with the install date, so the Cohorts of one Campaign were found by reading every Campaign of
-- the range: on each Campaign page, and in the Overview's check for a Campaign without Cohorts.
CREATE INDEX fact_cohort_daily_campaign_date_idx ON fact_cohort_daily (campaign_id, install_date);

-- migrate:down
DROP INDEX fact_cohort_daily_campaign_date_idx;

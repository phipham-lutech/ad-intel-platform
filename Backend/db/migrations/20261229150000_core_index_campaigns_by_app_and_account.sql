-- migrate:up
-- The App list names the Ad Accounts of each App. With the account in the index that read stays off the table. It also
-- serves every lookup by App alone, so it takes the place of the index on app_id.
CREATE INDEX campaigns_app_account_idx ON campaigns (app_id, ad_account_id);
DROP INDEX campaigns_app_id_idx;

-- migrate:down
CREATE INDEX campaigns_app_id_idx ON campaigns (app_id);
DROP INDEX campaigns_app_account_idx;

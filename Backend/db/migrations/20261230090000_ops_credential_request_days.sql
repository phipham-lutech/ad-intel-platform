-- migrate:up
-- How many requests the workers sent to a platform with each credential, per day in UTC+7. Data health shows it next to
-- the status of the key. AI keys need no counter: llm_key_attempts already keeps one row per call. Days before this
-- table existed were never counted, so the first day in it says from when the numbers can be read.
CREATE TABLE credential_request_days (
    credential_id uuid NOT NULL REFERENCES credentials(id) ON DELETE CASCADE,
    day date NOT NULL,
    requests bigint NOT NULL CHECK (requests > 0),
    PRIMARY KEY (credential_id, day)
);

-- migrate:down
DROP TABLE credential_request_days;

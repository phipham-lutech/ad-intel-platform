-- migrate:up
CREATE TABLE adjust_app_map (
  app_id uuid PRIMARY KEY REFERENCES apps (id) ON DELETE CASCADE,
  adjust_app_token text NOT NULL CHECK (adjust_app_token <> ''),
  CONSTRAINT adjust_app_map_adjust_app_token_key UNIQUE (adjust_app_token)
);

CREATE TABLE adjust_campaign_map (
  campaign_id uuid PRIMARY KEY REFERENCES campaigns (id) ON DELETE CASCADE,
  adjust_network text NOT NULL CHECK (adjust_network <> ''),
  adjust_campaign_key text NOT NULL CHECK (adjust_campaign_key <> ''),
  CONSTRAINT adjust_campaign_map_network_key_key UNIQUE (adjust_network, adjust_campaign_key)
);

-- migrate:down
DROP TABLE adjust_campaign_map;
DROP TABLE adjust_app_map;

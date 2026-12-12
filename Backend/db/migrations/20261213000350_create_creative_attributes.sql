-- migrate:up
CREATE TABLE creative_attributes (
  creative_id uuid NOT NULL REFERENCES creatives (id) ON DELETE CASCADE,
  attribute text NOT NULL CHECK (attribute IN (
    'format', 'concept', 'hook_type', 'hook_seconds', 'opening_visual', 'pace_bucket', 'cta', 'aspect_ratio',
    'audience', 'proof'
  )),
  source text NOT NULL CHECK (source IN ('manual', 'enrichment', 'naming', 'ai')),
  value text NOT NULL CHECK (value <> ''),
  confidence numeric(4, 3) NOT NULL DEFAULT 1 CHECK (confidence >= 0 AND confidence <= 1),
  naming_version_id uuid REFERENCES naming_conventions (id),
  decided_by uuid REFERENCES users (id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (creative_id, attribute, source),
  CONSTRAINT creative_attributes_naming_version CHECK ((source = 'naming') = (naming_version_id IS NOT NULL))
);

COMMENT ON TABLE creative_attributes IS
  'One row per creative, attribute and source. Several sources coexist; read creative_attributes_effective.';

CREATE INDEX creative_attributes_attribute_value_idx ON creative_attributes (attribute, value);
CREATE INDEX creative_attributes_naming_version_id_idx ON creative_attributes (naming_version_id)
  WHERE naming_version_id IS NOT NULL;
CREATE INDEX creative_attributes_decided_by_idx ON creative_attributes (decided_by) WHERE decided_by IS NOT NULL;

CREATE VIEW creative_attributes_effective AS
SELECT DISTINCT ON (creative_id, attribute)
  creative_id,
  attribute,
  value,
  source,
  confidence,
  naming_version_id,
  decided_by,
  updated_at
FROM creative_attributes
ORDER BY
  creative_id,
  attribute,
  CASE source WHEN 'manual' THEN 1 WHEN 'enrichment' THEN 2 WHEN 'naming' THEN 3 ELSE 4 END;

COMMENT ON VIEW creative_attributes_effective IS
  'Highest priority source wins: manual > enrichment > naming > ai. '
  'Confidence is always returned; consumers apply their own thresholds.';

-- migrate:down
DROP VIEW creative_attributes_effective;
DROP TABLE creative_attributes;

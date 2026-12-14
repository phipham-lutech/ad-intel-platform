-- migrate:up
CREATE TABLE creative_attribute_values (
  attribute text NOT NULL CHECK (attribute IN (
    'format', 'concept', 'hook_type', 'opening_visual', 'pace_bucket', 'cta', 'aspect_ratio', 'audience', 'proof'
  )),
  value text NOT NULL CHECK (value <> '' AND length(value) <= 64 AND value = btrim(value)),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (attribute, value)
);

COMMENT ON TABLE creative_attribute_values IS
  'Admin managed enum catalog of Creative Attribute values (spec 7.7). hook_seconds is numeric and has no catalog. '
  'A retired value stays on existing Creatives but is no longer accepted for new ones.';

CREATE INDEX creative_attribute_values_created_by_idx ON creative_attribute_values (created_by)
  WHERE created_by IS NOT NULL;

INSERT INTO creative_attribute_values (attribute, value)
VALUES
  ('format', 'ugc'), ('format', 'motion'), ('format', 'gameplay'), ('format', 'static'), ('format', 'playable'),
  ('concept', 'before_after'), ('concept', 'challenge'), ('concept', 'tutorial'), ('concept', 'testimonial'),
  ('concept', 'fail_clip'),
  ('hook_type', 'question'), ('hook_type', 'shock'), ('hook_type', 'story'), ('hook_type', 'demo'),
  ('hook_type', 'social_proof'),
  ('opening_visual', 'face'), ('opening_visual', 'gameplay'), ('opening_visual', 'product'),
  ('opening_visual', 'text_card'), ('opening_visual', 'animation'),
  ('pace_bucket', 'slow'), ('pace_bucket', 'medium'), ('pace_bucket', 'fast'),
  ('cta', 'install_now'), ('cta', 'play_now'), ('cta', 'try_free'), ('cta', 'learn_more'),
  ('aspect_ratio', '9x16'), ('aspect_ratio', '1x1'), ('aspect_ratio', '4x5'), ('aspect_ratio', '16x9'),
  ('audience', 'casual'), ('audience', 'core'), ('audience', 'women_25_45'), ('audience', 'seniors'),
  ('audience', 'kids_parents'),
  ('proof', 'rating'), ('proof', 'downloads'), ('proof', 'award'), ('proof', 'creator'), ('proof', 'none');

-- A Naming Convention version is immutable (FR-CRE-03): once written, only its status may move
-- (draft -> active -> retired). Changing the convention means writing version N+1.
CREATE FUNCTION naming_conventions_freeze() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'naming_conventions rows are immutable: write a new version instead'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.ad_account_id IS DISTINCT FROM OLD.ad_account_id
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.fields IS DISTINCT FROM OLD.fields
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'naming_conventions version % is immutable: write a new version instead', OLD.version
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER naming_conventions_freeze
BEFORE UPDATE OR DELETE ON naming_conventions
FOR EACH ROW EXECUTE FUNCTION naming_conventions_freeze();

-- migrate:down
DROP TRIGGER naming_conventions_freeze ON naming_conventions;
DROP FUNCTION naming_conventions_freeze();
DROP TABLE creative_attribute_values;

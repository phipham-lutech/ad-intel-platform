-- migrate:up
ALTER TABLE creative_attributes
  DROP CONSTRAINT creative_attributes_attribute_check,
  ADD CONSTRAINT creative_attributes_attribute_check CHECK (attribute IN (
    'format', 'concept', 'hook_type', 'hook_seconds', 'opening_visual', 'pace_bucket', 'cta', 'aspect_ratio',
    'audience', 'proof', 'character'
  ));

ALTER TABLE creative_attribute_values
  DROP CONSTRAINT creative_attribute_values_attribute_check,
  ADD CONSTRAINT creative_attribute_values_attribute_check CHECK (attribute IN (
    'format', 'concept', 'hook_type', 'opening_visual', 'pace_bucket', 'cta', 'aspect_ratio', 'audience', 'proof',
    'character'
  ));

ALTER TABLE lift_results
  DROP CONSTRAINT lift_results_attribute_check,
  ADD CONSTRAINT lift_results_attribute_check CHECK (attribute IN (
    'format', 'concept', 'hook_type', 'hook_seconds', 'opening_visual', 'pace_bucket', 'cta', 'aspect_ratio',
    'audience', 'proof', 'character'
  ));

-- Short drama and film values (spec creative-attribute-intelligence section 4); a first proposal for Team UA to review.
INSERT INTO creative_attribute_values (attribute, value)
VALUES
  ('format', 'film'), ('format', 'live_action'), ('format', 'slideshow'),
  ('concept', 'romance'), ('concept', 'revenge'), ('concept', 'billionaire'), ('concept', 'werewolf'),
  ('concept', 'rebirth'), ('concept', 'family_drama'), ('concept', 'mystery'), ('concept', 'comedy'),
  ('hook_type', 'cliffhanger'), ('hook_type', 'conflict'), ('hook_type', 'plot_twist'), ('hook_type', 'emotional'),
  ('character', 'female_lead'), ('character', 'male_lead'), ('character', 'couple'), ('character', 'ceo'),
  ('character', 'villain'), ('character', 'child'), ('character', 'elder'), ('character', 'creature'),
  ('character', 'gamer'), ('character', 'none'),
  ('opening_visual', 'action_scene'), ('opening_visual', 'dialogue'), ('opening_visual', 'close_up'),
  ('cta', 'watch_now'), ('cta', 'read_now'), ('cta', 'download'),
  ('audience', 'women_18_34'), ('audience', 'women_35_plus'), ('audience', 'men_18_34'), ('audience', 'men_35_plus')
ON CONFLICT (attribute, value) DO NOTHING;

-- migrate:down
DELETE FROM lift_results WHERE attribute = 'character';
DELETE FROM creative_attributes WHERE attribute = 'character';
DELETE FROM creative_attribute_values
 WHERE attribute = 'character'
    OR (attribute, value) IN (
      ('format', 'film'), ('format', 'live_action'), ('format', 'slideshow'),
      ('concept', 'romance'), ('concept', 'revenge'), ('concept', 'billionaire'), ('concept', 'werewolf'),
      ('concept', 'rebirth'), ('concept', 'family_drama'), ('concept', 'mystery'), ('concept', 'comedy'),
      ('hook_type', 'cliffhanger'), ('hook_type', 'conflict'), ('hook_type', 'plot_twist'),
      ('hook_type', 'emotional'),
      ('opening_visual', 'action_scene'), ('opening_visual', 'dialogue'), ('opening_visual', 'close_up'),
      ('cta', 'watch_now'), ('cta', 'read_now'), ('cta', 'download'),
      ('audience', 'women_18_34'), ('audience', 'women_35_plus'), ('audience', 'men_18_34'),
      ('audience', 'men_35_plus')
    );

ALTER TABLE lift_results
  DROP CONSTRAINT lift_results_attribute_check,
  ADD CONSTRAINT lift_results_attribute_check CHECK (attribute IN (
    'format', 'concept', 'hook_type', 'hook_seconds', 'opening_visual', 'pace_bucket', 'cta', 'aspect_ratio',
    'audience', 'proof'
  ));

ALTER TABLE creative_attribute_values
  DROP CONSTRAINT creative_attribute_values_attribute_check,
  ADD CONSTRAINT creative_attribute_values_attribute_check CHECK (attribute IN (
    'format', 'concept', 'hook_type', 'opening_visual', 'pace_bucket', 'cta', 'aspect_ratio', 'audience', 'proof'
  ));

ALTER TABLE creative_attributes
  DROP CONSTRAINT creative_attributes_attribute_check,
  ADD CONSTRAINT creative_attributes_attribute_check CHECK (attribute IN (
    'format', 'concept', 'hook_type', 'hook_seconds', 'opening_visual', 'pace_bucket', 'cta', 'aspect_ratio',
    'audience', 'proof'
  ));

-- migrate:up
CREATE FUNCTION formula_weights_valid(w jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  entry record;
  total numeric := 0;
BEGIN
  IF w IS NULL OR jsonb_typeof(w) <> 'object' THEN
    RETURN false;
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(w)) <> 6
     OR NOT (w ?& ARRAY['rev', 'acq', 'conv', 'ret', 'stab', 'trust']) THEN
    RETURN false;
  END IF;
  FOR entry IN SELECT value FROM jsonb_each(w) LOOP
    IF jsonb_typeof(entry.value) <> 'number' THEN
      RETURN false;
    END IF;
    IF (entry.value #>> '{}')::numeric < 0 THEN
      RETURN false;
    END IF;
    total := total + (entry.value #>> '{}')::numeric;
  END LOOP;
  RETURN abs(total - 1) < 0.0001;
END;
$$;

CREATE TABLE formula_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id uuid NOT NULL REFERENCES apps (id),
  os text NOT NULL CHECK (os IN ('android', 'ios')),
  weights jsonb NOT NULL CHECK (formula_weights_valid(weights)),
  thresholds jsonb NOT NULL CHECK (jsonb_typeof(thresholds) = 'object'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  CONSTRAINT formula_versions_active_has_activated_at CHECK (status <> 'active' OR activated_at IS NOT NULL)
);

COMMENT ON COLUMN formula_versions.weights IS
  'Keys rev, acq, conv, ret, stab, trust. Non-negative, sum 1. Frozen once active.';
COMMENT ON COLUMN formula_versions.thresholds IS 'Gate thresholds and good_score. Frozen once active.';

CREATE UNIQUE INDEX formula_versions_one_active_idx ON formula_versions (app_id, os) WHERE status = 'active';
CREATE INDEX formula_versions_app_os_idx ON formula_versions (app_id, os);
CREATE INDEX formula_versions_created_by_idx ON formula_versions (created_by);

CREATE FUNCTION formula_versions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'formula_versions: % version cannot be deleted', OLD.status USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'active' AND NEW.activated_at IS NULL THEN
      NEW.activated_at := now();
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'retired' THEN
    RAISE EXCEPTION 'formula_versions: retired version is immutable' USING ERRCODE = 'restrict_violation';
  END IF;

  IF OLD.status = 'active' THEN
    IF NEW.status NOT IN ('active', 'retired') THEN
      RAISE EXCEPTION 'formula_versions: active version can only be retired' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.app_id IS DISTINCT FROM OLD.app_id OR NEW.os IS DISTINCT FROM OLD.os
       OR NEW.weights IS DISTINCT FROM OLD.weights OR NEW.thresholds IS DISTINCT FROM OLD.thresholds
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.activated_at IS DISTINCT FROM OLD.activated_at THEN
      RAISE EXCEPTION 'formula_versions: active version is immutable, create a new version instead'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status = 'active' AND NEW.activated_at IS NULL THEN
    NEW.activated_at := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER formula_versions_guard
  BEFORE INSERT OR UPDATE OR DELETE ON formula_versions
  FOR EACH ROW EXECUTE FUNCTION formula_versions_guard();

-- migrate:down
DROP TABLE formula_versions;
DROP FUNCTION formula_versions_guard();
DROP FUNCTION formula_weights_valid(jsonb);

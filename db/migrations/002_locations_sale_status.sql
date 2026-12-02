-- VIP Motors Title Tracker — dealership locations and inventory sale status
CREATE TABLE IF NOT EXISTS locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS locations_name_unique ON locations (lower(location_name));

-- The three dealership locations are seeded once; the unique index keeps
-- repeated deployments from creating duplicates.
INSERT INTO locations (location_name)
VALUES ('VIP Motors IN'), ('VIP Motors OH'), ('VIP Motors Cincy')
ON CONFLICT DO NOTHING;

ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS sale_status text;
UPDATE vehicles SET sale_status = 'in_inventory' WHERE sale_status IS NULL;
ALTER TABLE vehicles ALTER COLUMN sale_status SET DEFAULT 'in_inventory';
ALTER TABLE vehicles ALTER COLUMN sale_status SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'vehicles_sale_status_check'
  ) THEN
    ALTER TABLE vehicles
      ADD CONSTRAINT vehicles_sale_status_check
      CHECK (sale_status IN ('in_inventory', 'sold'));
  END IF;
END
$$;

ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES locations (id);
UPDATE vehicles
   SET location_id = (SELECT id FROM locations ORDER BY location_name LIMIT 1)
 WHERE location_id IS NULL;
ALTER TABLE vehicles ALTER COLUMN location_id SET NOT NULL;

-- Customer details only apply to sold vehicles.
ALTER TABLE vehicles ALTER COLUMN customer_name DROP NOT NULL;

CREATE INDEX IF NOT EXISTS vehicles_location_idx ON vehicles (location_id);
CREATE INDEX IF NOT EXISTS vehicles_sale_status_idx ON vehicles (sale_status);

DROP TRIGGER IF EXISTS locations_set_updated_at ON locations;
CREATE TRIGGER locations_set_updated_at
  BEFORE UPDATE ON locations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

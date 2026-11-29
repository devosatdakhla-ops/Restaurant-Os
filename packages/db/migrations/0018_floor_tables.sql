CREATE TABLE floor_tables (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  zone_id uuid NOT NULL REFERENCES floor_zones(id),
  number text NOT NULL,
  seats integer NOT NULL DEFAULT 4,
  state text NOT NULL DEFAULT 'available',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT floor_tables_state_known CHECK (state IN ('available', 'occupied', 'reserved', 'unavailable')),
  CONSTRAINT floor_tables_seats_positive CHECK (seats > 0)
);

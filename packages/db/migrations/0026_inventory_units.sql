CREATE TABLE inventory_units (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  code text NOT NULL,
  name jsonb NOT NULL,
  base_factor numeric(18,6) NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inventory_units_unique UNIQUE (branch_id, code)
);

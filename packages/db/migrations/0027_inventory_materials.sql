CREATE TABLE inventory_materials (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  name jsonb NOT NULL,
  sku text,
  unit_id uuid NOT NULL REFERENCES inventory_units(id),
  reorder_level numeric(18,4) NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

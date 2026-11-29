CREATE TABLE inventory_balances (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  material_id uuid NOT NULL REFERENCES inventory_materials(id),
  quantity numeric(18,4) NOT NULL DEFAULT 0,
  average_cost_minor integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (branch_id, material_id)
);

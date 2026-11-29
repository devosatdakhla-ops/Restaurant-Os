CREATE TABLE inventory_movements (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  material_id uuid NOT NULL REFERENCES inventory_materials(id),
  kind text NOT NULL,
  quantity numeric(18,4) NOT NULL,
  unit_cost_minor integer,
  reason text,
  reference_id uuid,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inventory_movement_kind_known CHECK (kind IN ('receive','issue','transfer','waste','adjust','count')),
  CONSTRAINT inventory_movement_quantity_nonzero CHECK (quantity <> 0)
);

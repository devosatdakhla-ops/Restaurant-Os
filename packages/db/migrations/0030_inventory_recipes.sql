CREATE TABLE inventory_recipes (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  item_id uuid NOT NULL REFERENCES items(id),
  material_id uuid NOT NULL REFERENCES inventory_materials(id),
  quantity numeric(18,4) NOT NULL,
  unit_id uuid NOT NULL REFERENCES inventory_units(id),
  CONSTRAINT inventory_recipe_quantity_positive CHECK (quantity > 0)
);

CREATE TABLE inventory_purchase_lines (
  id uuid PRIMARY KEY,
  purchase_order_id uuid NOT NULL REFERENCES inventory_purchase_orders(id),
  material_id uuid NOT NULL REFERENCES inventory_materials(id),
  quantity numeric(18,4) NOT NULL,
  unit_cost_minor integer NOT NULL,
  CONSTRAINT inventory_purchase_quantity_positive CHECK (quantity > 0),
  CONSTRAINT inventory_purchase_cost_nonnegative CHECK (unit_cost_minor >= 0)
);

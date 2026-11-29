CREATE TABLE inventory_suppliers (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  name text NOT NULL,
  phone text,
  email text,
  archived_at timestamptz
);

CREATE TABLE accounting_accounts (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  code text NOT NULL,
  name text NOT NULL,
  type text NOT NULL,
  parent_id uuid REFERENCES accounting_accounts(id),
  is_system integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  CONSTRAINT accounting_accounts_type_known CHECK (type IN ('asset','liability','equity','revenue','expense')),
  CONSTRAINT accounting_accounts_code_unique UNIQUE (branch_id, code)
);

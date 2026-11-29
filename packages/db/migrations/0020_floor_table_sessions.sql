CREATE TABLE table_sessions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  table_id uuid NOT NULL REFERENCES floor_tables(id),
  waiter_id uuid NOT NULL REFERENCES users(id),
  order_id uuid REFERENCES orders(id),
  status text NOT NULL DEFAULT 'open',
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CONSTRAINT table_sessions_status_known CHECK (status IN ('open', 'closed'))
);

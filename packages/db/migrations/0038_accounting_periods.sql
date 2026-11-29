CREATE TABLE accounting_periods (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  start_date text NOT NULL,
  end_date text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  closed_at timestamptz,
  closed_by uuid REFERENCES users(id),
  CONSTRAINT accounting_period_status_known CHECK (status IN ('open','closed'))
);

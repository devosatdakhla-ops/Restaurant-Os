CREATE TABLE accounting_journals (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  period_id uuid REFERENCES accounting_periods(id),
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  description text NOT NULL,
  posted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounting_journals_source_unique UNIQUE (branch_id, source_type, source_id)
);

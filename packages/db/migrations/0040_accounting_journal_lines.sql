CREATE TABLE accounting_journal_lines (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  journal_id uuid NOT NULL REFERENCES accounting_journals(id),
  account_id uuid NOT NULL REFERENCES accounting_accounts(id),
  debit_minor integer NOT NULL DEFAULT 0,
  credit_minor integer NOT NULL DEFAULT 0,
  memo text,
  CONSTRAINT accounting_line_money CHECK (
    debit_minor >= 0 AND credit_minor >= 0 AND
    (debit_minor = 0 OR credit_minor = 0)
  )
);

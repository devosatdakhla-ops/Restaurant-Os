CREATE TABLE deliveries (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  branch_id uuid NOT NULL REFERENCES branches(id),
  order_id uuid NOT NULL REFERENCES orders(id),
  customer_id uuid REFERENCES customers(id),
  status text NOT NULL DEFAULT 'pending',
  driver_id uuid REFERENCES users(id),
  fee_minor integer NOT NULL DEFAULT 0,
  CONSTRAINT deliveries_status_known CHECK (status IN ('pending','assigned','in_transit','delivered','cancelled')),
  CONSTRAINT deliveries_fee_nonnegative CHECK (fee_minor >= 0)
);

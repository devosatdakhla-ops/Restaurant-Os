ALTER TABLE orders ADD COLUMN table_id uuid REFERENCES floor_tables(id);

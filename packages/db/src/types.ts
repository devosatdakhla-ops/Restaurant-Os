/** JSON that can be stored in a `jsonb` column and read back unchanged. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

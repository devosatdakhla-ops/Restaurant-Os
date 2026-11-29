/**
 * The shape of every id on the wire. A malformed id is not a row that
 * exists: it is a request the client got wrong, and the validation code says
 * so before the database is asked.
 */
export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

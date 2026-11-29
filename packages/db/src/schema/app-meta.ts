import { jsonb, pgTable, text } from 'drizzle-orm/pg-core';

import type { JsonValue } from '../types.js';

/**
 * Key/value store for schema-level facts, such as the format version of data
 * already written. Not application settings: those live in their own tables.
 */
export const appMeta = pgTable('app_meta', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<JsonValue>().notNull(),
});

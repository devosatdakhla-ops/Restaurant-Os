import type { Config } from 'drizzle-kit';

// `npm run db:generate` diffs the schema against the applied migrations and writes a new SQL file.
export default {
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
} satisfies Config;

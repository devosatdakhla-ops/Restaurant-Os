import { z } from 'zod';

/** Body of `GET /api/v1/health`. The screens parse every health answer with this. */
export const healthSchema = z.object({
  status: z.enum(['ok', 'down']),
  database: z.object({
    kind: z.enum(['pglite', 'pg']),
    status: z.enum(['up', 'down']),
  }),
  /** Which composition this server runs: the dashboard steers by it (M4-7). */
  role: z.enum(['branch', 'cloud']),
});

export type Health = z.infer<typeof healthSchema>;

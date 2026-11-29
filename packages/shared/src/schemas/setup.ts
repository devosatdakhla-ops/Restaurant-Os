import { z } from 'zod';

/**
 * The first-run setup: the one request that binds a server to a restaurant.
 * The body is strict like the sign-in bodies: a setup route refuses surprises.
 */

/** The branch code is short and printable: it prefixes every invoice number. */
export const branchCodeSchema = z.string().regex(/^[A-Za-z0-9-]{1,10}$/);

/** The person who signs in after the setup and owns the restaurant. */
const ownerSchema = z.object({
  displayName: z.string().min(1).max(120),
  email: z.preprocess(
    (value) => (typeof value === 'string' ? value.trim().toLowerCase() : value),
    z.string().email(),
  ),
  password: z.string().min(8).max(72),
});

export const setupRequestSchema = z
  .object({
    restaurantName: z.string().min(1).max(120),
    branchName: z.string().min(1).max(120),
    branchCode: branchCodeSchema,
    owner: ownerSchema,
  })
  .strict();

export type SetupRequest = z.infer<typeof setupRequestSchema>;

/**
 * The cloud server's first run: it binds the server to its first tenant and
 * its owner, and no branch — branches are born in the cloud by the pairing
 * of M4-2, each one with its own code and its own link code.
 */
export const cloudSetupRequestSchema = z
  .object({
    restaurantName: z.string().min(1).max(120),
    owner: ownerSchema,
  })
  .strict();

export type CloudSetupRequest = z.infer<typeof cloudSetupRequestSchema>;

export const setupStatusResponseSchema = z.object({
  /** True once the server is bound to a tenant and a branch. */
  completed: z.boolean(),
});

export type SetupStatusResponse = z.infer<typeof setupStatusResponseSchema>;

export const setupResponseSchema = z.object({
  tenantId: z.string().uuid(),
  branchId: z.string().uuid(),
  ownerId: z.string().uuid(),
});

export type SetupResponse = z.infer<typeof setupResponseSchema>;

/** What the cloud's first run answers: a tenant and an owner, no branch yet. */
export const cloudSetupResponseSchema = z.object({
  tenantId: z.string().uuid(),
  ownerId: z.string().uuid(),
});

export type CloudSetupResponse = z.infer<typeof cloudSetupResponseSchema>;

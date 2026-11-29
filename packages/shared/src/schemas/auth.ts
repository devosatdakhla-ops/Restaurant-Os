import { z } from 'zod';

/**
 * Bodies of the authentication routes, and the shape of the signed-in user the
 * screens parse out of every answer. The sign-in bodies are strict: an extra
 * field is a bug on the client, and a login route refuses surprises.
 */

/** A PIN is 4 to 8 digits: what a touch pad can enter, and no more. */
export const pinSchema = z.string().regex(/^\d{4,8}$/);

/** Body of `POST /api/v1/auth/pin`. The device, when known, is what wrong attempts lock. */
export const pinSignInSchema = z
  .object({
    pin: pinSchema,
    deviceId: z.string().uuid().optional(),
  })
  .strict();

/** Body of `POST /api/v1/auth/password`. The address is normalized before it is looked up. */
export const passwordSignInSchema = z
  .object({
    email: z.preprocess(
      (value) =>
        typeof value === 'string' ? value.trim().toLowerCase() : value,
      z.string().email(),
    ),
    password: z.string().min(8).max(72),
  })
  .strict();

/** The signed-in user, as `GET /api/v1/auth/me` and both sign-in routes answer. */
export const currentUserSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string(),
  email: z.string().email().nullable(),
  branchId: z.string().uuid().nullable(),
  /**
   * The till this session works on (M3-6): the shift screens read it to know
   * whether the shift rules apply to this session at all — a till session
   * carries its device, and an office sign-in answers null and sells
   * unbound, as the server's selling-shift rule decides.
   */
  deviceId: z.string().uuid().nullable(),
  /** Stable role keys, such as `cashier`. Display names stay in the language packs. */
  roles: z.array(z.string()),
});

export type CurrentUser = z.infer<typeof currentUserSchema>;

export const signInResponseSchema = z.object({ user: currentUserSchema });
export const meResponseSchema = signInResponseSchema;
export const signOutResponseSchema = z.object({ ended: z.boolean() });

export type SignInResponse = z.infer<typeof signInResponseSchema>;
export type MeResponse = z.infer<typeof meResponseSchema>;
export type SignOutResponse = z.infer<typeof signOutResponseSchema>;

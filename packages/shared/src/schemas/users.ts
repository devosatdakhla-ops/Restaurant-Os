import { z } from 'zod';

import { BUILT_IN_ROLE_KEYS } from '../permissions.js';

/**
 * The users and roles schemas (M1-9): the back office's people, their roles,
 * and the PIN a floor user signs in with. Strict like every body in this app.
 *
 * The answers never carry a PIN or a password: a secret, once given, lives in
 * its hash and nowhere else — not even the audit line that says it changed.
 */

/** The roles a user may hold, as the client sends them: the built-in keys. */
export const userRoleKeysSchema = z
  .array(z.enum(BUILT_IN_ROLE_KEYS))
  .min(1, 'A user holds at least one role');

export type UserRoleKeysInput = z.infer<typeof userRoleKeysSchema>;

/** The PIN a floor user signs in with: 4 to 8 digits, checked before hashing. */
export const pinSchema = z
  .string()
  .regex(/^\d{4,8}$/, 'The PIN is 4 to 8 digits');

export const passwordSchema = z.string().min(8).max(72);

/**
 * Creating a user: a name, the roles, and one way to sign in — floor roles by
 * PIN, back-office roles by e-mail and password. Both at once is legal.
 */
export const userCreateSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80),
    email: z.string().trim().toLowerCase().email().max(200).optional(),
    password: passwordSchema.optional(),
    pin: pinSchema.optional(),
    roleKeys: userRoleKeysSchema,
  })
  .strict()
  .superRefine((input, ctx) => {
    const hasEmailWay =
      input.email !== undefined && input.password !== undefined;
    const hasPinWay = input.pin !== undefined;
    if (!hasEmailWay && !hasPinWay) {
      ctx.addIssue({
        code: 'custom',
        path: ['pin'],
        message:
          'A user needs a way to sign in: a PIN, or an e-mail with a password',
      });
    }
    if (input.email !== undefined && input.password === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['password'],
        message: 'An e-mail needs a password',
      });
    }
    if (input.password !== undefined && input.email === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['email'],
        message: 'A password needs an e-mail',
      });
    }
  });

export type UserCreateInput = z.infer<typeof userCreateSchema>;

export const userUpdateSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80).optional(),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email()
      .max(200)
      .nullable()
      .optional(),
    isActive: z.boolean().optional(),
    roleKeys: userRoleKeysSchema.optional(),
  })
  .strict();

export type UserUpdateInput = z.infer<typeof userUpdateSchema>;

/** The body of the PIN reset: the new PIN, and nothing else rides with it. */
export const pinResetSchema = z.object({ pin: pinSchema }).strict();

export type PinResetInput = z.infer<typeof pinResetSchema>;

/** A user as the API answers it: no secret ever rides here. */
export const userSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string(),
  email: z.string().nullable(),
  isActive: z.boolean(),
  roleKeys: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type UserDto = z.infer<typeof userSchema>;

/** A built-in role, for the read-only display of what each one may do. */
export const roleSchema = z.object({
  key: z.string(),
  permissions: z.array(z.string()),
  isSystem: z.boolean(),
});

export type RoleDto = z.infer<typeof roleSchema>;

export const userListSchema = z.array(userSchema);
export type UserListDto = z.infer<typeof userListSchema>;

export const roleListSchema = z.array(roleSchema);
export type RoleListDto = z.infer<typeof roleListSchema>;

import { AppError, ERROR_CODES } from '@ros/shared/errors';
import { z, type ZodType } from 'zod';

/**
 * Validates a request body with its schema, and turns a refusal into the one
 * error shape, with the field report in `details`. Route handlers stay free of
 * try/catch.
 */
export function parseBody<Schema extends ZodType>(
  schema: Schema,
  body: unknown,
): z.output<Schema> {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new AppError(ERROR_CODES.validationFailed, 'Invalid request body', {
      details: z.flattenError(result.error),
    });
  }
  return result.data;
}

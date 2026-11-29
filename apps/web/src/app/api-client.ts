import { ERROR_CODES } from '@ros/shared/errors';
import type { ZodType } from 'zod';

import { ApiError, toKnownCode } from './api-error.js';

/** The one error shape the API produces: `{ error: { code, message, details? } }`. */
function errorEnvelope(
  body: unknown,
): { code: string; message: string; details: unknown } | undefined {
  if (typeof body !== 'object' || body === null || !('error' in body)) {
    return undefined;
  }
  const error = (body as { error: unknown }).error;
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const { code, message, details } = error as {
    code?: unknown;
    message?: unknown;
    details?: unknown;
  };
  if (typeof code !== 'string') {
    return undefined;
  }
  return {
    code,
    message: typeof message === 'string' ? message : code,
    details,
  };
}

/**
 * Calls the API and returns the body, checked against `schema`.
 *
 * Every failure comes back as an ApiError with a stable code: the server
 * rejected the request, the server could not be reached, or the answer did
 * not have the shape this build expects.
 */
export async function fetchJson<T>(
  url: string,
  schema: ZodType<T>,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'same-origin', ...init });
  } catch {
    throw new ApiError(
      ERROR_CODES.networkUnreachable,
      'The server could not be reached.',
      0,
    );
  }

  const text = await response.text();
  let body: unknown;
  try {
    body = text.length > 0 ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }

  if (!response.ok) {
    const envelope = errorEnvelope(body);
    if (envelope !== undefined) {
      throw new ApiError(
        toKnownCode(envelope.code),
        envelope.message,
        response.status,
        envelope.details,
      );
    }
    throw new ApiError(
      ERROR_CODES.internalUnexpected,
      `The server answered ${response.status}.`,
      response.status,
    );
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(
      ERROR_CODES.responseInvalid,
      'The server answer did not have the expected shape.',
      response.status,
      parsed.error.issues,
    );
  }
  return parsed.data;
}

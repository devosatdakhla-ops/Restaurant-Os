import { ERROR_CODES } from '@ros/shared/errors';
import {
  type CurrentUser,
  meResponseSchema,
  signInResponseSchema,
  signOutResponseSchema,
} from '@ros/shared/schemas/auth';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { fetchJson } from '../../app/api-client.js';
import { ApiError } from '../../app/api-error.js';
import { tillDeviceId } from './device.js';

/** Cache key of the signed-in user. One entry, read by every guard and screen. */
export const SESSION_QUERY_KEY = ['auth', 'me'] as const;

/**
 * Reads the session from the server. No session is the normal state of a floor
 * device, so a 401 answers `null` and the screen shows the entrance — only a
 * broken server or an unexpected answer counts as a failure.
 */
async function loadSession(): Promise<CurrentUser | null> {
  try {
    const body = await fetchJson('/api/v1/auth/me', meResponseSchema);
    return body.user;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return null;
    }
    throw error;
  }
}

export function useSession(): UseQueryResult<CurrentUser | null, ApiError> {
  return useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: loadSession,
    // Guards read this on every navigation; five minutes keeps moving between
    // surfaces from hammering /auth/me while still noticing an expired session
    // when a screen mounts.
    staleTime: 5 * 60 * 1000,
  });
}

export function useSignInByPin(): UseMutationResult<
  CurrentUser,
  ApiError,
  string
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (pin: string): Promise<CurrentUser> => {
      const body = await fetchJson('/api/v1/auth/pin', signInResponseSchema, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // صندوقُ هذا المتصفح يسافر مع الدخول (M3-6): جلسةُ الكاشير تحمل
        // جهازها فتقرأ ورديةَ صندوقها، وقفلُ رموز الخطأ يحصى على الجهاز (P5).
        body: JSON.stringify({ pin, deviceId: tillDeviceId() }),
      });
      return body.user;
    },
    // The cache is the session: writing the user into it flips every guard at
    // once, and the entrance screen follows the user back where they came from.
    onSuccess: (user) => queryClient.setQueryData(SESSION_QUERY_KEY, user),
  });
}

export function useSignInByPassword(): UseMutationResult<
  CurrentUser,
  ApiError,
  { email: string; password: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      email: string;
      password: string;
    }): Promise<CurrentUser> => {
      const body = await fetchJson(
        '/api/v1/auth/password',
        signInResponseSchema,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(input),
        },
      );
      return body.user;
    },
    onSuccess: (user) => queryClient.setQueryData(SESSION_QUERY_KEY, user),
  });
}

export function useSignOut(): UseMutationResult<boolean, ApiError, void> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<boolean> => {
      const body = await fetchJson(
        '/api/v1/auth/logout',
        signOutResponseSchema,
        {
          method: 'POST',
        },
      );
      return body.ended;
    },
    // Even when the server cannot be reached the screen goes back to the
    // entrance: the cookie dies with its expiry, and nothing here depends on it.
    onSettled: () => queryClient.setQueryData(SESSION_QUERY_KEY, null),
  });
}

/**
 * True when an error means the session itself is gone — expired or revoked.
 * The query cache listens for it: dropping the cached user sends every guarded
 * screen back to the entrance (plan §5.3), keeping the local cart for the next
 * sign-in.
 */
export function isSessionExpiredError(error: unknown): boolean {
  return (
    error instanceof ApiError && error.code === ERROR_CODES.authUnauthenticated
  );
}

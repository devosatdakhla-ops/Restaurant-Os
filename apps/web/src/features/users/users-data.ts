import {
  type PinResetInput,
  type RoleDto,
  roleListSchema,
  type UserCreateInput,
  type UserDto,
  userListSchema,
  userSchema,
  type UserUpdateInput,
} from '@ros/shared/schemas/users';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import type { ZodType } from 'zod';

import { fetchJson } from '../../app/api-client.js';
import { ApiError } from '../../app/api-error.js';

/**
 * The data of the people pages (M1-9): the tenant's users with their role
 * keys, the built-in roles with their permission keys for the read-only
 * display, and the writes the editors send. No answer ever carries a secret:
 * the API says so, and the schemas here would refuse one anyway.
 *
 * A successful write invalidates the users cache, so the list and the row
 * the editor just changed tell the same story.
 */

const JSON_HEADERS = { 'content-type': 'application/json' } as const;

/** One key family for everything the users pages cache. */
export const USERS_CACHE_KEY = ['users'] as const;

export function useUsers(): UseQueryResult<UserDto[], ApiError> {
  return useQuery({
    queryKey: [...USERS_CACHE_KEY, 'people'] as const,
    queryFn: () => fetchJson('/api/v1/users', userListSchema),
    staleTime: 30_000,
  });
}

export function useRoles(): UseQueryResult<RoleDto[], ApiError> {
  return useQuery({
    queryKey: [...USERS_CACHE_KEY, 'roles'] as const,
    queryFn: () => fetchJson('/api/v1/roles', roleListSchema),
    staleTime: 300_000,
  });
}

export function useCreateUser(): UseMutationResult<
  UserDto,
  ApiError,
  UserCreateInput
> {
  return useUsersWriteMutation((input) => ({
    url: '/api/v1/users',
    schema: userSchema,
    body: input,
    method: 'POST',
  }));
}

export function useUpdateUser(): UseMutationResult<
  UserDto,
  ApiError,
  { id: string; input: UserUpdateInput }
> {
  return useUsersWriteMutation(({ id, input }) => ({
    url: `/api/v1/users/${id}`,
    schema: userSchema,
    body: input,
    method: 'PATCH',
  }));
}

/** The answer carries the user, and never the new PIN. */
export function useResetPin(): UseMutationResult<
  UserDto,
  ApiError,
  { id: string; input: PinResetInput }
> {
  return useUsersWriteMutation(({ id, input }) => ({
    url: `/api/v1/users/${id}/pin/reset`,
    schema: userSchema,
    body: input,
    method: 'POST',
  }));
}

/** One write of the people pages: fetch, then invalidate the users cache. */
function useUsersWriteMutation<Variables, Result>(
  requestOf: (variables: Variables) => {
    url: string;
    schema: ZodType<Result>;
    body: unknown;
    method: 'POST' | 'PATCH';
  },
): UseMutationResult<Result, ApiError, Variables> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (variables: Variables) => {
      const request = requestOf(variables);
      return fetchJson(request.url, request.schema, {
        method: request.method,
        headers: JSON_HEADERS,
        body: JSON.stringify(request.body),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: USERS_CACHE_KEY });
    },
  });
}

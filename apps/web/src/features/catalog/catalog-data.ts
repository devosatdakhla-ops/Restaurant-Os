import {
  type BilingualNameDto,
  type CategoryDto,
  categoryListSchema,
  categorySchema,
  type CategoryUpdateInput,
  type ComboGroupDto,
  comboGroupListSchema,
  comboGroupSchema,
  type ComboGroupUpdateInput,
  type ItemAvailabilityInput,
  type ItemDto,
  itemListSchema,
  itemSchema,
  type ItemUpdateInput,
  type ModifierGroupDto,
  modifierGroupListSchema,
  modifierGroupSchema,
  type ModifierGroupUpdateInput,
  type ModifierOptionDto,
  modifierOptionSchema,
  type ModifierOptionUpdateInput,
  type StationDto,
  stationListSchema,
  type TaxRateDto,
  taxRateListSchema,
} from '@ros/shared/schemas/catalog';
import {
  type UploadDto,
  uploadResponseSchema,
} from '@ros/shared/schemas/settings';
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
 * The data of the management pages: the whole menu including the archive,
 * the tax rates, and the writes the editors send. The answers are the same
 * routes the floor reads, with `includeArchived=true` — an archived row the
 * manager cannot see is a row they cannot restore.
 *
 * Every successful write invalidates the whole catalog cache: the lists of
 * the page and of the cashier ride one cache, and a write must leave them
 * telling the same story.
 */

const JSON_HEADERS = { 'content-type': 'application/json' } as const;

/** One key family for everything the catalog pages cache. */
export const CATALOG_CACHE_KEY = ['catalog'] as const;

export function useAdminCategories(): UseQueryResult<CategoryDto[], ApiError> {
  return useQuery({
    queryKey: [...CATALOG_CACHE_KEY, 'categories'] as const,
    queryFn: () =>
      fetchJson('/api/v1/categories?includeArchived=true', categoryListSchema),
    staleTime: 30_000,
  });
}

export function useAdminItems(): UseQueryResult<ItemDto[], ApiError> {
  return useQuery({
    queryKey: [...CATALOG_CACHE_KEY, 'items'] as const,
    queryFn: () =>
      fetchJson('/api/v1/items?includeArchived=true', itemListSchema),
    staleTime: 30_000,
  });
}

export function useAdminTaxRates(): UseQueryResult<TaxRateDto[], ApiError> {
  return useQuery({
    queryKey: [...CATALOG_CACHE_KEY, 'tax-rates'] as const,
    queryFn: () => fetchJson('/api/v1/tax-rates', taxRateListSchema),
    staleTime: 60_000,
  });
}

export function useAdminStations(): UseQueryResult<StationDto[], ApiError> {
  return useQuery({
    queryKey: [...CATALOG_CACHE_KEY, 'stations'] as const,
    queryFn: () => fetchJson('/api/v1/stations', stationListSchema),
    staleTime: 30_000,
  });
}

export function useAdminModifierGroups(): UseQueryResult<
  ModifierGroupDto[],
  ApiError
> {
  return useQuery({
    queryKey: [...CATALOG_CACHE_KEY, 'modifier-groups'] as const,
    queryFn: () =>
      fetchJson(
        '/api/v1/modifier-groups?includeArchived=true',
        modifierGroupListSchema,
      ),
    staleTime: 30_000,
  });
}

export function useAdminCombos(): UseQueryResult<ComboGroupDto[], ApiError> {
  return useQuery({
    queryKey: [...CATALOG_CACHE_KEY, 'combos'] as const,
    queryFn: () =>
      fetchJson('/api/v1/combos?includeArchived=true', comboGroupListSchema),
    staleTime: 30_000,
  });
}

/** The upload the item editor sends (M1-5's route); the answer carries the URL. */
export function useUpload(): UseMutationResult<UploadDto, ApiError, File> {
  return useMutation({
    mutationFn: async (file: File): Promise<UploadDto> => {
      const form = new FormData();
      form.append('file', file);
      // No content-type header here: the browser writes the multipart boundary.
      return fetchJson('/api/v1/uploads', uploadResponseSchema, {
        method: 'POST',
        body: form,
      });
    },
  });
}

export function useCreateCategory(): UseMutationResult<
  CategoryDto,
  ApiError,
  { name: BilingualNameDto; sortOrder?: number }
> {
  return useWriteMutation((input) => ({
    url: '/api/v1/categories',
    schema: categorySchema,
    body: input,
    method: 'POST',
  }));
}

export function useUpdateCategory(): UseMutationResult<
  CategoryDto,
  ApiError,
  { id: string; input: CategoryUpdateInput }
> {
  return useWriteMutation(({ id, input }) => ({
    url: `/api/v1/categories/${id}`,
    schema: categorySchema,
    body: input,
    method: 'PATCH',
  }));
}

/** The mutation types the editor pages share in their props. */
export type UseCreateItem = ReturnType<typeof useCreateItem>;
export type UseCreateComboGroup = ReturnType<typeof useCreateComboGroup>;

export function useCreateItem(): UseMutationResult<
  ItemDto,
  ApiError,
  {
    name: BilingualNameDto;
    categoryId: string;
    price: number;
    taxRateId: string;
    stationId?: string | null;
    prepSeconds?: number;
    sortOrder?: number;
    type?: 'simple' | 'combo';
  }
> {
  return useWriteMutation((input) => ({
    url: '/api/v1/items',
    schema: itemSchema,
    body: input,
    method: 'POST',
  }));
}

export function useUpdateItem(): UseMutationResult<
  ItemDto,
  ApiError,
  { id: string; input: ItemUpdateInput }
> {
  return useWriteMutation(({ id, input }) => ({
    url: `/api/v1/items/${id}`,
    schema: itemSchema,
    body: input,
    method: 'PATCH',
  }));
}

/** The sold-out toggle (M1-6): the floor's own route, sent from the list too. */
export function useSetAvailability(): UseMutationResult<
  ItemDto,
  ApiError,
  ItemAvailabilityInput & { id: string }
> {
  return useWriteMutation(({ id, isAvailable }) => ({
    url: `/api/v1/items/${id}/availability`,
    schema: itemSchema,
    body: { isAvailable },
    method: 'PATCH',
  }));
}

// ---------------------------------------------------------------------------
// The modifier groups and the combo groups of M1-8
// ---------------------------------------------------------------------------

export function useCreateModifierGroup(): UseMutationResult<
  ModifierGroupDto,
  ApiError,
  {
    name: BilingualNameDto;
    minSelections?: number;
    maxSelections?: number | null;
    sortOrder?: number;
  }
> {
  return useWriteMutation((input) => ({
    url: '/api/v1/modifier-groups',
    schema: modifierGroupSchema,
    body: input,
    method: 'POST',
  }));
}

export function useUpdateModifierGroup(): UseMutationResult<
  ModifierGroupDto,
  ApiError,
  { id: string; input: ModifierGroupUpdateInput }
> {
  return useWriteMutation(({ id, input }) => ({
    url: `/api/v1/modifier-groups/${id}`,
    schema: modifierGroupSchema,
    body: input,
    method: 'PATCH',
  }));
}

export function useCreateModifierOption(): UseMutationResult<
  ModifierOptionDto,
  ApiError,
  {
    modifierGroupId: string;
    name: BilingualNameDto;
    priceDelta?: number;
    stationId?: string | null;
    isDefault?: boolean;
    sortOrder?: number;
  }
> {
  return useWriteMutation((input) => ({
    url: '/api/v1/modifier-options',
    schema: modifierOptionSchema,
    body: input,
    method: 'POST',
  }));
}

export function useUpdateModifierOption(): UseMutationResult<
  ModifierOptionDto,
  ApiError,
  { id: string; input: ModifierOptionUpdateInput }
> {
  return useWriteMutation(({ id, input }) => ({
    url: `/api/v1/modifier-options/${id}`,
    schema: modifierOptionSchema,
    body: input,
    method: 'PATCH',
  }));
}

export function useCreateComboGroup(): UseMutationResult<
  ComboGroupDto,
  ApiError,
  {
    comboItemId: string;
    name: BilingualNameDto;
    minSelections?: number;
    maxSelections?: number | null;
    sortOrder?: number;
    items?: {
      itemId: string;
      priceDelta?: number;
      isDefault?: boolean;
      sortOrder?: number;
    }[];
  }
> {
  return useWriteMutation((input) => ({
    url: '/api/v1/combos',
    schema: comboGroupSchema,
    body: input,
    method: 'POST',
  }));
}

export function useUpdateComboGroup(): UseMutationResult<
  ComboGroupDto,
  ApiError,
  { id: string; input: ComboGroupUpdateInput }
> {
  return useWriteMutation(({ id, input }) => ({
    url: `/api/v1/combos/${id}`,
    schema: comboGroupSchema,
    body: input,
    method: 'PATCH',
  }));
}

/** One write of the management pages: fetch, then invalidate the catalog cache. */
function useWriteMutation<Variables, Result>(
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
      void queryClient.invalidateQueries({ queryKey: CATALOG_CACHE_KEY });
    },
  });
}

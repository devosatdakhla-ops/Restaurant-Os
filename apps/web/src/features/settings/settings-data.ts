import {
  type StationCreateInput,
  type StationDto,
  stationSchema,
  type StationUpdateInput,
  type TaxRateCreateInput,
  type TaxRateDto,
  taxRateSchema,
  type TaxRateUpdateInput,
} from '@ros/shared/schemas/catalog';
import { type PrintJobDto, printJobSchema } from '@ros/shared/schemas/printing';
import {
  type BranchSettingsDto,
  branchSettingsSchema,
  type BranchSettingsUpdateInput,
  type KdsScreenCreateInput,
  type KdsScreenDto,
  kdsScreenListSchema,
  kdsScreenSchema,
  type KdsScreenUpdateInput,
  type PrinterCreateInput,
  type PrinterDto,
  printerListSchema,
  printerSchema,
  type PrinterUpdateInput,
  type TenderTypeCreateInput,
  type TenderTypeDto,
  tenderTypeListSchema,
  tenderTypeSchema,
  type TenderTypeUpdateInput,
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
import { CATALOG_CACHE_KEY } from '../catalog/catalog-data.js';

/**
 * The data of the settings pages (M1-10): the branch and its invoice, the
 * ways the customer pays, the printers, the kitchen screens, and the tax
 * rates and stations the branch's menu charges and routes by. The tax rates
 * and the stations are catalog rows — the cashier's menu reads them — so a
 * write here invalidates the catalog cache as well, and the two halves of
 * the back office keep telling the same story.
 */

const JSON_HEADERS = { 'content-type': 'application/json' } as const;

/** One key family for everything the settings pages cache. */
export const SETTINGS_CACHE_KEY = ['settings'] as const;

/**
 * The paths the settings read and write, on the server this page talks to.
 * On the branch the routes are its own; on the cloud they are branch-scoped
 * (M4-7), and the branch the picker named is the scope every URL carries.
 */
function settingsUrl(path: string, branchId?: string): string {
  const scoped = branchId === undefined ? path : `/branches/${branchId}${path}`;
  return `/api/v1${scoped}`;
}

export function useBranch(
  branchId?: string,
): UseQueryResult<BranchSettingsDto, ApiError> {
  return useQuery({
    queryKey: [...SETTINGS_CACHE_KEY, 'branch', branchId ?? 'own'] as const,
    queryFn: () =>
      // The branch reads its own row under its own name; the cloud serves the
      // same answer under the branch the picker named (M4-7).
      fetchJson(
        branchId === undefined
          ? '/api/v1/branches/current'
          : `/api/v1/branches/${branchId}/settings`,
        branchSettingsSchema,
      ),
    staleTime: 30_000,
  });
}

export function useTenderTypes(
  branchId?: string,
): UseQueryResult<TenderTypeDto[], ApiError> {
  return useQuery({
    queryKey: [
      ...SETTINGS_CACHE_KEY,
      'tender-types',
      branchId ?? 'own',
    ] as const,
    queryFn: () =>
      fetchJson(
        `${settingsUrl('/tender-types', branchId)}?includeArchived=true`,
        tenderTypeListSchema,
      ),
    staleTime: 30_000,
  });
}

export function usePrinters(
  branchId?: string,
): UseQueryResult<PrinterDto[], ApiError> {
  return useQuery({
    queryKey: [...SETTINGS_CACHE_KEY, 'printers', branchId ?? 'own'] as const,
    queryFn: () =>
      fetchJson(
        `${settingsUrl('/printers', branchId)}?includeArchived=true`,
        printerListSchema,
      ),
    staleTime: 30_000,
  });
}

export function useKdsScreens(
  branchId?: string,
): UseQueryResult<KdsScreenDto[], ApiError> {
  return useQuery({
    queryKey: [
      ...SETTINGS_CACHE_KEY,
      'kds-devices',
      branchId ?? 'own',
    ] as const,
    queryFn: () =>
      fetchJson(
        `${settingsUrl('/kds-devices', branchId)}?includeArchived=true`,
        kdsScreenListSchema,
      ),
    staleTime: 30_000,
  });
}

export function useUpdateBranch(
  branchId?: string,
): UseMutationResult<BranchSettingsDto, ApiError, BranchSettingsUpdateInput> {
  return useSettingsWriteMutation((input) => ({
    url:
      branchId === undefined
        ? '/api/v1/branches/current'
        : `/api/v1/branches/${branchId}/settings`,
    schema: branchSettingsSchema,
    body: input,
    method: 'PATCH',
  }));
}

export function useCreateTenderType(
  branchId?: string,
): UseMutationResult<TenderTypeDto, ApiError, TenderTypeCreateInput> {
  return useSettingsWriteMutation((input) => ({
    url: settingsUrl('/tender-types', branchId),
    schema: tenderTypeSchema,
    body: input,
    method: 'POST',
  }));
}

export function useUpdateTenderType(
  branchId?: string,
): UseMutationResult<
  TenderTypeDto,
  ApiError,
  { id: string; input: TenderTypeUpdateInput }
> {
  return useSettingsWriteMutation(({ id, input }) => ({
    url: settingsUrl(`/tender-types/${id}`, branchId),
    schema: tenderTypeSchema,
    body: input,
    method: 'PATCH',
  }));
}

export function useCreatePrinter(
  branchId?: string,
): UseMutationResult<PrinterDto, ApiError, PrinterCreateInput> {
  return useSettingsWriteMutation((input) => ({
    url: settingsUrl('/printers', branchId),
    schema: printerSchema,
    body: input,
    method: 'POST',
  }));
}

export function useUpdatePrinter(
  branchId?: string,
): UseMutationResult<
  PrinterDto,
  ApiError,
  { id: string; input: PrinterUpdateInput }
> {
  return useSettingsWriteMutation(({ id, input }) => ({
    url: settingsUrl(`/printers/${id}`, branchId),
    schema: printerSchema,
    body: input,
    method: 'PATCH',
  }));
}

export function useCreateKdsScreen(
  branchId?: string,
): UseMutationResult<KdsScreenDto, ApiError, KdsScreenCreateInput> {
  return useSettingsWriteMutation((input) => ({
    url: settingsUrl('/kds-devices', branchId),
    schema: kdsScreenSchema,
    body: input,
    method: 'POST',
  }));
}

export function useUpdateKdsScreen(
  branchId?: string,
): UseMutationResult<
  KdsScreenDto,
  ApiError,
  { id: string; input: KdsScreenUpdateInput }
> {
  return useSettingsWriteMutation(({ id, input }) => ({
    url: settingsUrl(`/kds-devices/${id}`, branchId),
    schema: kdsScreenSchema,
    body: input,
    method: 'PATCH',
  }));
}

/**
 * صفحة الاختبار (M2-12): `POST /printers/:id/test` يطبع فاتورة اختبار على
 * الطابعة التي سمّاها المشغّل، فيتأكد أن العنوان والترميز يعملان قبل أول
 * بيع. الجواب مهمة الطباعة المنشأة، وحالتها تصل عبر حدث `print.status`.
 */
export function useTestPrinter(): UseMutationResult<
  PrintJobDto,
  ApiError,
  { id: string }
> {
  return useMutation({
    mutationFn: ({ id }) =>
      fetchJson(`/api/v1/printers/${id}/test`, printJobSchema, {
        method: 'POST',
      }),
  });
}

// ---------------------------------------------------------------------------
// The tax rates and the stations — catalog rows the settings page manages.
// These two stay the branch's own routes only (M4-6): on the cloud the menu
// crosses by adoption, and the branch-scoped URLs the server never served
// would answer 404 — so the writes here take no branch scope at all.
// ---------------------------------------------------------------------------

export function useCreateTaxRate(): UseMutationResult<
  TaxRateDto,
  ApiError,
  TaxRateCreateInput
> {
  return useSettingsWriteMutation((input) => ({
    url: settingsUrl('/tax-rates'),
    schema: taxRateSchema,
    body: input,
    method: 'POST',
  }));
}

export function useUpdateTaxRate(): UseMutationResult<
  TaxRateDto,
  ApiError,
  { id: string; input: TaxRateUpdateInput }
> {
  return useSettingsWriteMutation(({ id, input }) => ({
    url: settingsUrl(`/tax-rates/${id}`),
    schema: taxRateSchema,
    body: input,
    method: 'PATCH',
  }));
}

export function useCreateStation(): UseMutationResult<
  StationDto,
  ApiError,
  StationCreateInput
> {
  return useSettingsWriteMutation((input) => ({
    url: settingsUrl('/stations'),
    schema: stationSchema,
    body: input,
    method: 'POST',
  }));
}

export function useUpdateStation(): UseMutationResult<
  StationDto,
  ApiError,
  { id: string; input: StationUpdateInput }
> {
  return useSettingsWriteMutation(({ id, input }) => ({
    url: settingsUrl(`/stations/${id}`),
    schema: stationSchema,
    body: input,
    method: 'PATCH',
  }));
}

/** One write of the settings pages: fetch, then invalidate both caches. */
function useSettingsWriteMutation<Variables, Result>(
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
      void queryClient.invalidateQueries({ queryKey: SETTINGS_CACHE_KEY });
      void queryClient.invalidateQueries({ queryKey: CATALOG_CACHE_KEY });
    },
  });
}

/**
 * The tax rate the manager typed, in percent, as the basis points the API
 * carries. `20` and `20.5` are legal; anything beyond two decimals, negative,
 * or over 100 is not. `null` says the field is not a rate yet.
 */
export function percentToRateBp(text: string): number | null {
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) {
    return null;
  }
  const percent = Number(text);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    return null;
  }
  return Math.round(percent * 100);
}

/** The rate the list shows, back in the percent the manager typed. */
export function rateBpToPercent(rateBp: number): string {
  return (rateBp / 100).toFixed(2).replace(/\.00$/, '');
}

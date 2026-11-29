import { type MenuDto } from '@ros/shared/schemas/catalog';
import {
  type CashMovementDto,
  type CashMovementInput,
  cashMovementSchema,
  type CloseShiftResponseDto,
  closeShiftResponseSchema,
  type DrawerOpenInput,
  type PrintShiftResponseDto,
  printShiftResponseSchema,
  type ShiftDto,
  type ShiftReportDto,
  shiftReportSchema,
  shiftSchema,
} from '@ros/shared/schemas/shifts';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { z } from 'zod';

import { fetchJson } from '../../app/api-client.js';
import { ApiError } from '../../app/api-error.js';

/**
 * بياناتُ الوردية على الأرضية (M3-6): الجهازُ يقرأ ورديةَ الحالية، يفتحها،
 * يغلقها بالجرد، يحرك النقد ويفتح الدرج بموافقتيهما، ويطبع X — وكلُّ فعلٍ
 * يُبطل مفتاحَ الوردية فتعود الشاشةُ إلى ما يقوله الخادم، وأحداثُ
 * `shift.updated` تنبيهٌ لا حقيقة (القرار A5).
 */

const JSON_HEADERS = { 'content-type': 'application/json' } as const;

/** One key family for everything the shift screens cache. */
export const SHIFT_CACHE_KEY = ['shifts'] as const;

export type { ShiftDto };

const currentShiftEnvelopeSchema = z
  .object({ shift: shiftSchema.nullable() })
  .strict();

/** الورديةُ الحالية لجهاز الجلسة: بلا ورديةٍ يجيب { shift: null }. */
export function useCurrentShift(): UseQueryResult<ShiftDto | null, ApiError> {
  return useQuery({
    queryKey: [...SHIFT_CACHE_KEY, 'current'] as const,
    queryFn: async () => {
      const body = currentShiftEnvelopeSchema.parse(
        await fetchJson('/api/v1/shifts/current', currentShiftEnvelopeSchema),
      );
      return body.shift;
    },
    staleTime: 5_000,
  });
}

/** يفتح ورديةً بمبلغها الافتتاحي على جهاز الجلسة. */
export function useOpenShift(): UseMutationResult<ShiftDto, ApiError, number> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (openingFloatMinor: number) =>
      fetchJson('/api/v1/shifts', shiftSchema, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ openingFloatMinor }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SHIFT_CACHE_KEY });
    },
  });
}

/** يغلق الوردية بالجرد: الخادمُ يطلب الموافقةَ حين يتجاوز الفرقُ الحدَّ. */
export function useCloseShift(): UseMutationResult<
  CloseShiftResponseDto,
  ApiError,
  {
    shiftId: string;
    countedByKind: Record<string, number>;
    approvalPin?: string;
  }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ shiftId, countedByKind, approvalPin }) => {
      const body: Record<string, unknown> = { countedByKind };
      if (approvalPin !== undefined && approvalPin !== '') {
        body.approval = { pin: approvalPin };
      }
      return fetchJson(
        `/api/v1/shifts/${shiftId}/close`,
        closeShiftResponseSchema,
        {
          method: 'POST',
          headers: JSON_HEADERS,
          body: JSON.stringify(body),
        },
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SHIFT_CACHE_KEY });
    },
  });
}

/** يغلق الوردية قسراً بسببٍ وموافقة. */
export function useForceClose(): UseMutationResult<
  CloseShiftResponseDto,
  ApiError,
  { shiftId: string; reason: string; approvalPin: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ shiftId, reason, approvalPin }) =>
      fetchJson(
        `/api/v1/shifts/${shiftId}/force-close`,
        closeShiftResponseSchema,
        {
          method: 'POST',
          headers: JSON_HEADERS,
          body: JSON.stringify({ reason, approval: { pin: approvalPin } }),
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SHIFT_CACHE_KEY });
    },
  });
}

/** يدخل نقداً أو يخرجه بسببٍ وموافقة. */
export function useCashMovement(): UseMutationResult<
  CashMovementDto,
  ApiError,
  CashMovementInput
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) =>
      fetchJson('/api/v1/cash-movements', cashMovementSchema, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SHIFT_CACHE_KEY });
    },
  });
}

/** يفتح الدرج دون بيع بموافقة. */
export function useDrawerOpen(): UseMutationResult<
  CashMovementDto,
  ApiError,
  DrawerOpenInput & { shiftId: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ shiftId, reason, approval }) =>
      fetchJson('/api/v1/drawer/open', cashMovementSchema, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          shiftId,
          ...(reason === undefined ? {} : { reason }),
          approval,
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SHIFT_CACHE_KEY });
    },
  });
}

/** يقرأ تقرير X الحيَّ لعرضه في نافذة الوردية قبل طباعته. */
export function useXReport(
  shiftId: string | null,
): UseQueryResult<ShiftReportDto, ApiError> {
  return useQuery({
    queryKey: [...SHIFT_CACHE_KEY, 'x', shiftId] as const,
    queryFn: () =>
      fetchJson(`/api/v1/shifts/${shiftId}/x-report`, shiftReportSchema),
    enabled: shiftId !== null,
    staleTime: 0,
  });
}

/** يطبع تقرير X على الورق: مهمةٌ دائمةٌ تحمل التقريرَ لحظةَ الطلب. */
export function usePrintX(): UseMutationResult<
  PrintShiftResponseDto,
  ApiError,
  string
> {
  return useMutation({
    mutationFn: (shiftId: string) =>
      fetchJson(`/api/v1/shifts/${shiftId}/print-x`, printShiftResponseSchema, {
        method: 'POST',
        headers: JSON_HEADERS,
      }),
  });
}

/** قرارُ الفرع الذي تحمله شاشةُ الوردية من جواب المنيو، كما تحمله شاشةُ الدفع. */
export interface ShiftRules {
  requireOpenShift: boolean;
  cashVarianceLimitMinor: number;
}

/** القاعدتان من المنيو نفسِه، بديلَيهما ما يقرؤه الخادم. */
export function shiftRulesOf(menu: MenuDto | undefined): ShiftRules {
  return {
    requireOpenShift: menu?.requireOpenShift ?? true,
    cashVarianceLimitMinor: menu?.cashVarianceLimitMinor ?? 5000,
  };
}

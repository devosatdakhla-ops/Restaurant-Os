import {
  type StationDto,
  stationListSchema,
} from '@ros/shared/schemas/catalog';
import { type BoardDto, boardSchema } from '@ros/shared/schemas/kds';
import {
  type BumpInput,
  type BumpResponseDto,
  bumpResponseSchema,
  type KdsScreenInfoDto,
  kdsScreenInfoSchema,
} from '@ros/shared/schemas/kds';
import {
  type OrderDto,
  type OrderListDto,
  orderListSchema,
  orderSchema,
} from '@ros/shared/schemas/orders';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { fetchJson } from '../../app/api-client.js';
import { ApiError } from '../../app/api-error.js';

/**
 * بياناتُ المطبخ (M2-17/M2-18): الطابور وهوية الشاشة ويدُ السطر. كلُّ فعلٍ
 * يُبطل الطابورَ فتعود الشاشةُ إلى ما يقوله الخادم — الأحداثُ تنبيهٌ
 * (القرار A5) والجوابُ هو الحقيقة.
 */

const JSON_HEADERS = { 'content-type': 'application/json' } as const;

/** One key family for everything the kitchen screens cache. */
export const KDS_CACHE_KEY = ['kds'] as const;
/** شاشةُ النداء تجلس على مفتاحها، والأحداث تلقطها مع المطبخ. */
export const BOARD_CACHE_KEY = ['board'] as const;

/** هويةُ الشاشة من جهازها: الاسم والمحطة (null عرضُ كل المحطات). */
export function useKdsScreen(
  deviceId: string,
): UseQueryResult<KdsScreenInfoDto, ApiError> {
  return useQuery({
    queryKey: [...KDS_CACHE_KEY, 'screen', deviceId] as const,
    queryFn: () =>
      fetchJson(`/api/v1/kds/devices/${deviceId}`, kdsScreenInfoSchema),
    staleTime: 60_000,
  });
}

/** طابورُ المطبخ: ما أُرسل ولم يُسلَّم، الأقدم أولاً، بمحطة الشاشة أو بلاها. */
export function useKdsQueue(
  stationId: string | null,
): UseQueryResult<OrderListDto, ApiError> {
  return useQuery({
    queryKey: [...KDS_CACHE_KEY, 'orders', stationId ?? 'all'] as const,
    queryFn: () =>
      stationId == null
        ? fetchJson('/api/v1/kds/orders', orderListSchema)
        : fetchJson(
            `/api/v1/kds/orders?stationId=${encodeURIComponent(stationId)}`,
            orderListSchema,
          ),
    staleTime: 5_000,
  });
}

/** شاشةُ النداء: الأرقام الجاهزة وعدد من قيد التحضير. */
export function useBoard(): UseQueryResult<BoardDto, ApiError> {
  return useQuery({
    queryKey: BOARD_CACHE_KEY,
    queryFn: () => fetchJson('/api/v1/board', boardSchema),
    staleTime: 5_000,
  });
}

/** أسماءُ المحطات لعرض «كل المحطات»: قراءةُ كتالوجٍ يملكها المطبخ. */
export function useStationNames(): UseQueryResult<StationDto[], ApiError> {
  return useQuery({
    queryKey: [...KDS_CACHE_KEY, 'stations'] as const,
    queryFn: () => fetchJson('/api/v1/stations', stationListSchema),
    staleTime: 60_000,
  });
}

/** يغيّر حالة سطرٍ إلى تحضير أو جهوز: إسقاطُ السطر باللمس طريقُه هنا. */
export function usePatchLine(): UseMutationResult<
  OrderDto,
  ApiError,
  { orderId: string; lineId: string; lineStatus: 'cooking' | 'ready' }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, lineId, lineStatus }) =>
      fetchJson(`/api/v1/orders/${orderId}/lines/${lineId}`, orderSchema, {
        method: 'PATCH',
        headers: JSON_HEADERS,
        body: JSON.stringify({ lineStatus }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: KDS_CACHE_KEY });
      void queryClient.invalidateQueries({ queryKey: BOARD_CACHE_KEY });
    },
  });
}

/** يسقط كل ما انتظر المطبخ: طلباً بعينه أو كل ما تعده محطة. */
export function useBump(): UseMutationResult<
  BumpResponseDto,
  ApiError,
  BumpInput
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) =>
      fetchJson('/api/v1/kds/bump', bumpResponseSchema, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: KDS_CACHE_KEY });
      void queryClient.invalidateQueries({ queryKey: BOARD_CACHE_KEY });
    },
  });
}

/** يعيد آخر سطرٍ أُسقط إلى العمل، ويصحّح الطلبَ إن جهاز بذلك الإسقاط. */
export function useRecall(): UseMutationResult<OrderDto, ApiError, void> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      fetchJson('/api/v1/kds/recall', orderSchema, {
        method: 'POST',
        headers: JSON_HEADERS,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: KDS_CACHE_KEY });
      void queryClient.invalidateQueries({ queryKey: BOARD_CACHE_KEY });
    },
  });
}

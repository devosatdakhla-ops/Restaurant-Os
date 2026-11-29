import {
  type OrderDto,
  type OrderListDto,
  orderListSchema,
  orderSchema,
  type RefundOrderInput,
  refundOrderSchema,
  type ReprintResponseDto,
  reprintResponseSchema,
  type SplitOrderInput,
  type SplitOrderResponseDto,
  splitOrderResponseSchema,
  splitOrderSchema,
  type VoidOrderInput,
  voidOrderSchema,
} from '@ros/shared/schemas/orders';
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
 * عملياتُ الكاشير (M2-16): قائمةُ الطلبات، والتقسيم، والإلغاء والاسترجاع
 * بموافقتيهما، وإعادة الطباعة. كلُّ كتابةٍ
 * تُبطل قائمةَ الطلبات فتروي الشاشاتُ قصةً واحدة. (التعليق والاستئناف
 * يسلكان شاشةَ الكاشير نفسها: استئنافٌ يحمل السلة، والدفعُ بوضع `place`
 * من `orders-data`.)
 */

const JSON_HEADERS = { 'content-type': 'application/json' } as const;
const ORDERS_CACHE_KEY = ['orders'] as const;

/** قائمةُ طلبات الفرع (الأحدث أولاً، محدودة). */
export function useOrders(): UseQueryResult<OrderListDto, ApiError> {
  return useQuery({
    queryKey: ORDERS_CACHE_KEY,
    queryFn: () => fetchJson('/api/v1/orders', orderListSchema),
    staleTime: 10_000,
  });
}

/** طفرٌ عام: يفحص الجسم بمخططه ثم يرسل ويفحص الجواب ويبطل القائمة. */
function useOrderMutation<Variables, Result>(
  requestOf: (variables: Variables) => {
    url: string;
    schema: ZodType<Result>;
    body?: unknown;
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
        ...(request.body !== undefined
          ? { body: JSON.stringify(request.body) }
          : {}),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ORDERS_CACHE_KEY });
    },
  });
}

/** ينقل أسطرَ سلةٍ مؤجلة إلى سلةٍ مؤجلة جديدة. */
export function useSplitCart(): UseMutationResult<
  SplitOrderResponseDto,
  ApiError,
  { orderId: string; lineIds: string[] }
> {
  return useOrderMutation(({ orderId, lineIds }) => {
    const body: SplitOrderInput = { lineIds };
    splitOrderSchema.parse(body);
    return {
      url: `/api/v1/orders/${orderId}/split`,
      schema: splitOrderResponseSchema,
      body,
      method: 'POST',
    };
  });
}

/** يلغي طلباً: سبباً وموافقة PIN صاحب `orders.void`. */
export function useVoidOrder(): UseMutationResult<
  OrderDto,
  ApiError,
  { orderId: string; input: VoidOrderInput }
> {
  return useOrderMutation(({ orderId, input }) => {
    voidOrderSchema.parse(input);
    return {
      url: `/api/v1/orders/${orderId}/void`,
      schema: orderSchema,
      body: input,
      method: 'POST',
    };
  });
}

/** يسترجع من طلب: كلياً أو بأسطر أو بمبلغ، بموافقة PIN. */
export function useRefundOrder(): UseMutationResult<
  OrderDto,
  ApiError,
  { orderId: string; input: RefundOrderInput }
> {
  return useOrderMutation(({ orderId, input }) => {
    refundOrderSchema.parse(input);
    return {
      url: `/api/v1/orders/${orderId}/refund`,
      schema: orderSchema,
      body: input,
      method: 'POST',
    };
  });
}

/** يعيد طباعة فاتورة الطلب بموافقة PIN (M2-12). */
export function useReprint(): UseMutationResult<
  ReprintResponseDto,
  ApiError,
  { orderId: string; pin: unknown }
> {
  return useOrderMutation(({ orderId, pin }) => ({
    url: `/api/v1/orders/${orderId}/reprint`,
    schema: reprintResponseSchema,
    body: { approval: { pin } },
    method: 'POST',
  }));
}

/** يسلم الطلب إلى الزبون: من الجهوز فقط، فالجاهز يُسلَّم ويغيب عن النداء. */
export function useCompleteOrder(): UseMutationResult<
  OrderDto,
  ApiError,
  { orderId: string }
> {
  return useOrderMutation(({ orderId }) => ({
    url: `/api/v1/orders/${orderId}/complete`,
    schema: orderSchema,
    method: 'POST',
  }));
}

import {
  type OrderDto,
  orderSchema,
  type PlaceOrderInput,
  placeOrderSchema,
} from '@ros/shared/schemas/orders';
import {
  useMutation,
  type UseMutationResult,
  useQueryClient,
} from '@tanstack/react-query';
import type { ZodType } from 'zod';

import { fetchJson } from '../../app/api-client.js';
import { ApiError } from '../../app/api-error.js';
import { type CartState, toCartInput } from './cart-store.js';

/** مفتاحُ قائمة الطلبات، كما تحمله `orders-ops` — البيعُ أحدُها فتُبطَل معه. */
const ORDERS_CACHE_KEY = ['orders'] as const;

/**
 * إرسالُ الطلب (M2-15): السلةُ المحفوظة تُقرأ كما هي إلى `POST /orders`
 * بوضع `place` — الأسعار منها محوّلة والخادم يعيد التسعير — ومفتاحُ
 * منع التكرار يولّده الكاشير لكل عمليةِ دفعٍ (قرار M2-4: إعادة الإرسال
 * تجد البيع الأول). والسلةُ التي تحمل خصماً تحمل موافقتِه معها: رمزٌ
 * يفحصه الخادم داخل معاملة البيع، فلا خصم يمر بلا موافقٍ مسمّى.
 * والنجاحُ يُبطل قائمةَ الطلبات فترى لوحةُ العمليات البيعَ الجديد بلا
 * إعادة تحميل.
 */
export function placeOrderBody(
  state: CartState,
  payments: PlaceOrderInput['payments'],
  idempotencyKey: string,
  approval?: PlaceOrderInput['approval'],
): PlaceOrderInput {
  return {
    mode: 'place',
    cart: toCartInput(state),
    payments,
    idempotencyKey,
    ...(approval !== undefined ? { approval } : {}),
  };
}

export function usePlaceOrder(): UseMutationResult<
  OrderDto,
  ApiError,
  {
    state: CartState;
    payments: PlaceOrderInput['payments'];
    idempotencyKey: string;
    approval?: PlaceOrderInput['approval'];
  }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ state, payments, idempotencyKey, approval }) => {
      const body = placeOrderBody(state, payments, idempotencyKey, approval);
      // المخطط نفسه الذي يفحصه الخادم: ما لا يعبره هنا لا يسافر.
      placeOrderSchema.parse(body);
      return fetchJson('/api/v1/orders', orderSchema as ZodType<OrderDto>, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ORDERS_CACHE_KEY });
    },
  });
}

/** مفتاحُ منع تكرارٍ من لسان الجلسة: فريدٌ لكل عمليةٍ لكل كاشير. */
export function newIdempotencyKey(): string {
  const random = crypto.randomUUID().replaceAll('-', '').slice(0, 16);
  return `pos-${Date.now()}-${random}`;
}

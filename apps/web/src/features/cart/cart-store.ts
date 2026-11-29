import {
  cartDeliverySchema,
  type CartInput,
  cartLineSchema,
  type OrderType,
  orderTypeSchema,
} from '@ros/shared/schemas/cart';
import { z } from 'zod';

/**
 * سلةُ الكاشير (M2-13): حالةٌ تُحفظ في `sessionStorage` فتعيش إعادةَ
 * التحميل وتموت بإغلاق اللسان — لسانٌ جديد يسأل جديدًا، فلا سلةَ زبونٍ
 * آخر تورث. شكلُها مخططُ السلة المشترك نفسه: مصفوفتا الخيارات تحملان
 * في كل سطر دائماً (priceCart يأخذ السلة كما هي)، والقرارُ الافتراضي
 * سفري حتى يختار الكاشير.
 *
 * ما يُحفظ هو ما يُرسل لاحقاً إلى `POST /orders` (M2-15) — فلا تحويلٍ
 * بين المحفوظ والمُرسل، ولا سعرٍ في السلة: المعاينة تُحسب من اللقطة.
 */

export interface CartLineState {
  itemId: string;
  quantity: number;
  modifierOptionIds: string[];
  comboChoices: Array<{ comboGroupId: string; itemId: string }>;
}

export interface CartState {
  lines: CartLineState[];
  orderType: OrderType;
  tableNumber?: string;
  delivery?: { name: string; phone: string; address: string; feeMinor: number };
  /** الخصم المطبَّق على السلة: نسبةٌ بنقاط أساس، بعد موافقة المدير (M2-15). */
  discount?: { kind: 'percent'; percentBp: number };
}

const STORAGE_KEY = 'ros.cart.v1';

/** ما يُقبل من المخزن: شكلُ السلة ذاته بلا سقفِ سطرٍ واحد، والفارغة تُقبل. */
const persistedCartSchema = z
  .object({
    lines: z.array(cartLineSchema).max(50),
    orderType: orderTypeSchema,
    tableNumber: z.string().trim().min(1).max(20).optional(),
    delivery: cartDeliverySchema.optional(),
    // الخصم يسافر مع المحفوظ (M2-15): بلا هذا الحقل كان صارمُ المخطط يرفض
    // السلة المخصومة كلها عند الاسترداد فتُفقد بلا أثر. نسبةٌ بنقاط أساس،
    // كما تُطبّقها شاشة الدفع — ومخطط المبلغ طريق مستقبلٍ حين يأتي.
    discount: z
      .object({
        kind: z.literal('percent'),
        percentBp: z.number().int().min(0).max(10_000),
      })
      .strict()
      .optional(),
  })
  .strict();

export function emptyCart(): CartState {
  return { lines: [], orderType: 'takeaway' };
}

/** يسترد السلة من المخزن، وما لا يشبه سلةً يُهمل بصمتٍ — فلا كارتاً تالفة تُسقط الشاشة. */
export function loadCart(storage: Pick<Storage, 'getItem'>): CartState {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) {
    return emptyCart();
  }
  try {
    const parsed = persistedCartSchema.parse(JSON.parse(raw));
    return { ...parsed };
  } catch {
    return emptyCart();
  }
}

/** يحفظ السلة كما هي — الاستثناء يُترك للمعالج الافتراضي: فشلُ الحفظ عطلٌ يُرى. */
export function saveCart(
  state: CartState,
  storage: Pick<Storage, 'setItem'>,
): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(state));
}

/** سلةُ الحالة إلى مدخلِ السلة المشترك: القرارُ يرافق حقوله والخصم معها. */
export function toCartInput(state: CartState): CartInput {
  return {
    lines: state.lines.map((line) => ({
      itemId: line.itemId,
      quantity: line.quantity,
      modifierOptionIds: line.modifierOptionIds,
      comboChoices: line.comboChoices,
    })),
    orderType: state.orderType,
    ...(state.orderType === 'dine_in' && state.tableNumber !== undefined
      ? { tableNumber: state.tableNumber }
      : {}),
    ...(state.orderType === 'delivery' && state.delivery !== undefined
      ? { delivery: state.delivery }
      : {}),
    ...(state.discount !== undefined ? { discount: state.discount } : {}),
  };
}

/** بصمةُ بنية السطر: نفس الصنف ونفس الخيارات ونفس البدائل = نفس السطر. */
function lineSignature(line: CartState['lines'][number]): string {
  return [
    line.itemId,
    [...line.modifierOptionIds].sort().join(','),
    line.comboChoices
      .map((choice) => `${choice.comboGroupId}:${choice.itemId}`)
      .sort()
      .join(','),
  ].join('|');
}

/**
 * خطوةُ الإضافة: السطرُ المتماثل بنيةً مع سطرٍ قائمٍ يُدمج فيه بزيادة
 * الكمية — نفس الصنف ونفس الخيارات طلبٌ واحد مهما تكرر — والمختلف سطرٌ
 * مستقل جديد.
 */
export function addLineTo(
  state: CartState,
  line: CartState['lines'][number],
): CartState {
  const signature = lineSignature(line);
  const existingIndex = state.lines.findIndex(
    (candidate) => lineSignature(candidate) === signature,
  );
  if (existingIndex >= 0) {
    return {
      ...state,
      lines: state.lines.map((candidate, position) =>
        position === existingIndex
          ? {
              ...candidate,
              quantity: Math.min(candidate.quantity + line.quantity, 999),
            }
          : candidate,
      ),
    };
  }
  return { ...state, lines: [...state.lines, line] };
}

/** خطوةُ إضافة بسيطة: الصنفُ ذاته في السلة يزيد الكمية، وغيرُه سطرٌ جديد. */
export function addItemTo(state: CartState, itemId: string): CartState {
  return addLineTo(state, {
    itemId,
    quantity: 1,
    modifierOptionIds: [],
    comboChoices: [],
  });
}

export function setQuantityIn(
  state: CartState,
  itemId: string,
  quantity: number,
): CartState {
  if (!Number.isInteger(quantity)) {
    return state;
  }
  if (quantity <= 0) {
    return {
      ...state,
      lines: state.lines.filter((line) => line.itemId !== itemId),
    };
  }
  return {
    ...state,
    lines: state.lines.map((line) =>
      line.itemId === itemId
        ? { ...line, quantity: Math.min(quantity, 999) }
        : line,
    ),
  };
}

export function removeLineFrom(state: CartState, itemId: string): CartState {
  return {
    ...state,
    lines: state.lines.filter((line) => line.itemId !== itemId),
  };
}

/**
 * عملياتُ السطر على رقمِه (M2-13/M2-14): سطران للصنف نفسه بخياراتٍ مختلِفة
 * سطران مستقلان — فالعملية على أحدِهما لا تمسّ الآخر. المعاينة تعرض أسطر
 * الأصناف بترتيب أسطر السلة نفسه، فالرقم خارطةٌ صحيحة بينهما.
 */
export function setQuantityAtIn(
  state: CartState,
  index: number,
  quantity: number,
): CartState {
  if (!Number.isInteger(quantity)) {
    return state;
  }
  if (index < 0 || index >= state.lines.length) {
    return state;
  }
  if (quantity <= 0) {
    return {
      ...state,
      lines: state.lines.filter((_, position) => position !== index),
    };
  }
  return {
    ...state,
    lines: state.lines.map((line, position) =>
      position === index
        ? { ...line, quantity: Math.min(quantity, 999) }
        : line,
    ),
  };
}

export function removeLineAtIn(state: CartState, index: number): CartState {
  if (index < 0 || index >= state.lines.length) {
    return state;
  }
  return {
    ...state,
    lines: state.lines.filter((_, position) => position !== index),
  };
}

/** يستبدل سطراً بقائمةٍ على رقمِه (تعديلُ الخيارات، M2-14). */
export function replaceLineAt(
  state: CartState,
  index: number,
  line: CartState['lines'][number],
): CartState {
  if (index < 0 || index >= state.lines.length) {
    return state;
  }
  return {
    ...state,
    lines: state.lines.map((existing, position) =>
      position === index ? line : existing,
    ),
  };
}

export function setOrderTypeIn(
  state: CartState,
  orderType: OrderType,
): CartState {
  return { ...state, orderType };
}

export function setTableNumberIn(
  state: CartState,
  tableNumber: string | undefined,
): CartState {
  return { ...state, tableNumber };
}

export function setDeliveryIn(
  state: CartState,
  delivery: CartState['delivery'],
): CartState {
  return { ...state, delivery };
}

/** يضبط خصمَ السلة (نسبةٌ بنقاط أساس) — بوابةُ موافقة المدير قبله (M2-15). */
export function setDiscountIn(
  state: CartState,
  discount: { kind: 'percent'; percentBp: number } | undefined,
): CartState {
  return { ...state, discount };
}

export function clearCart(): CartState {
  return emptyCart();
}

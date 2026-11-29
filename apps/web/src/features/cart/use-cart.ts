import { formatMoney } from '@ros/shared/format-money';
import { minor } from '@ros/shared/money';
import { priceCart, type PricedLine } from '@ros/shared/pricing/engine';
import { snapshotFromMenu } from '@ros/shared/pricing/menu-snapshot';
import type { CatalogSnapshot } from '@ros/shared/pricing/snapshot';
import type { MenuDto } from '@ros/shared/schemas/catalog';
import { useCallback, useMemo, useState } from 'react';

import { describeCartErrorKey } from './cart-errors.js';
import {
  addLineTo,
  type CartLineState,
  type CartState,
  clearCart,
  loadCart,
  removeLineAtIn,
  removeLineFrom,
  replaceLineAt,
  saveCart,
  setDeliveryIn,
  setDiscountIn,
  setOrderTypeIn,
  setQuantityAtIn,
  setQuantityIn,
  setTableNumberIn,
  toCartInput,
} from './cart-store.js';

/**
 * عقلُ الكاشير (M2-13): السلةُ محفوظة في `sessionStorage` فتعيش إعادةَ
 * التحميل، والمعاينةُ حسابٌ فوري بالمحرك المشترك على اللقطة المبنية من
 * المنيو — فما يراه الكاشير هو ما سيحصّله الخادم، والدوالّ واحدة
 * (قرار §9.9).
 *
 * المعاينة تُحسب بـuseMemo ولا تُخزَّن: كلُّ نقرةٍ تحسب من جديد، والحساب
 * نقيٌّ رخيص. وخطأُها (نافدٌ بلغ السلة قبل أن يُعلَّم) يُترجم مفتاحَ
 * رسالةٍ في مكان المجموع.
 */

export interface CartPreview {
  totalMinor: number;
  netMinor: number;
  taxMinor: number;
  quantityTotal: number;
  lines: PricedLine[];
}

export interface UseCart {
  cart: CartState;
  preview: CartPreview | null;
  previewErrorKey: string | null;
  addItem: (itemId: string) => void;
  addLine: (line: CartState['lines'][number]) => void;
  setLines: (lines: CartLineState[]) => void;
  /** قديمةٌ بالمعرّف: تُمسّ كل أسطر الصنف، خُلّت لسلةٍ بسيطة — الفهرسُ الصحيح. */
  setQuantity: (itemId: string, quantity: number) => void;
  /** قديمةٌ بالمعرّف: انظر setQuantity. */
  removeLine: (itemId: string) => void;
  /** الكمية على سطرٍ بعينه برقمِه: سطرا الصنف نفسه بخياراتٍ مختلِفة سطران. */
  setQuantityAt: (index: number, quantity: number) => void;
  /** الحذف على سطرٍ بعينه برقمِه. */
  removeLineAt: (index: number) => void;
  replaceLine: (
    itemId: string,
    index: number,
    line: CartState['lines'][number],
  ) => void;
  setOrderType: (orderType: CartState['orderType']) => void;
  setTableNumber: (tableNumber: string | undefined) => void;
  setDelivery: (delivery: CartState['delivery']) => void;
  setDiscount: (
    discount: { kind: 'percent'; percentBp: number } | undefined,
  ) => void;
  clear: () => void;
}

export function useCart(menu: MenuDto | undefined): UseCart {
  const [cart, setCart] = useState<CartState>(() =>
    loadCart(window.sessionStorage),
  );

  /**
   * كلُّ مُحدِّثٍ يمرر عبر حفظٍ فوري: لا نافذةَ ضياعٍ بين الحالة والمخزن —
   * إعادةُ التحميل في أي لحظة تجد السلة كما تركها الكاشير.
   */
  const update = useCallback((next: CartState): void => {
    saveCart(next, window.sessionStorage);
    setCart(next);
  }, []);

  // اللقطة تُبنى حين يأتي المنيو: المعدلات على الأصناف وقرارُ التوصيل
  // يسافران في الجواب — فما قبل الجواب لا معاينة له.
  const snapshot: CatalogSnapshot | undefined = useMemo(
    () => (menu === undefined ? undefined : snapshotFromMenu(menu)),
    [menu],
  );

  const previewResult = useMemo<
    | {
        ok: true;
        preview: CartPreview;
      }
    | {
        ok: false;
        errorKey: string;
      }
    | null
  >(() => {
    if (snapshot === undefined || cart.lines.length === 0) {
      return null;
    }
    try {
      const priced = priceCart(toCartInput(cart), snapshot);
      return {
        ok: true,
        preview: {
          totalMinor: priced.totalMinor,
          netMinor: priced.netMinor,
          taxMinor: priced.taxMinor,
          quantityTotal: priced.quantityTotal,
          lines: priced.lines,
        },
      };
    } catch (error) {
      return { ok: false, errorKey: describeCartErrorKey(error) };
    }
  }, [cart, snapshot]);

  const addItem = useCallback(
    (itemId: string) =>
      update(
        addLineTo(loadCart(window.sessionStorage), {
          itemId,
          quantity: 1,
          modifierOptionIds: [],
          comboChoices: [],
        }),
      ),
    [update],
  );
  const addLine = useCallback(
    (line: CartState['lines'][number]) =>
      update(addLineTo(loadCart(window.sessionStorage), line)),
    [update],
  );
  const setLines = useCallback(
    (lines: CartLineState[]) =>
      update({ ...loadCart(window.sessionStorage), lines }),
    [update],
  );
  const setQuantity = useCallback(
    (itemId: string, quantity: number) =>
      update(setQuantityIn(loadCart(window.sessionStorage), itemId, quantity)),
    [update],
  );
  const removeLine = useCallback(
    (itemId: string) =>
      update(removeLineFrom(loadCart(window.sessionStorage), itemId)),
    [update],
  );
  const setQuantityAt = useCallback(
    (index: number, quantity: number) =>
      update(setQuantityAtIn(loadCart(window.sessionStorage), index, quantity)),
    [update],
  );
  const removeLineAt = useCallback(
    (index: number) =>
      update(removeLineAtIn(loadCart(window.sessionStorage), index)),
    [update],
  );
  const replaceLine = useCallback(
    (itemId: string, index: number, line: CartState['lines'][number]) =>
      update(replaceLineAt(loadCart(window.sessionStorage), index, line)),
    [update],
  );
  const setOrderType = useCallback(
    (orderType: CartState['orderType']) =>
      update(setOrderTypeIn(loadCart(window.sessionStorage), orderType)),
    [update],
  );
  const setTableNumber = useCallback(
    (tableNumber: string | undefined) =>
      update(setTableNumberIn(loadCart(window.sessionStorage), tableNumber)),
    [update],
  );
  const setDelivery = useCallback(
    (delivery: CartState['delivery']) =>
      update(setDeliveryIn(loadCart(window.sessionStorage), delivery)),
    [update],
  );
  const setDiscount = useCallback(
    (discount: { kind: 'percent'; percentBp: number } | undefined) =>
      update(setDiscountIn(loadCart(window.sessionStorage), discount)),
    [update],
  );
  const clear = useCallback(() => update(clearCart()), [update]);

  return {
    cart,
    preview: previewResult?.ok === true ? previewResult.preview : null,
    previewErrorKey:
      previewResult?.ok === false ? previewResult.errorKey : null,
    addItem,
    addLine,
    setLines,
    setQuantity,
    removeLine,
    setQuantityAt,
    removeLineAt,
    replaceLine,
    setOrderType,
    setTableNumber,
    setDelivery,
    setDiscount,
    clear,
  };
}

/**
 * المبالغ على شاشة الكاشير: الأرقام الغربية وعملة MAD دائماً (المغرب
 * يعرضها كذلك)، فالمنسّق الفرنسي هو الوضع الثابت — لا يقلب مع لغة
 * الواجهة، والنص يبقى قابلاً للمطابقة في الاختبار.
 */
export function formatMinor(amount: number): string {
  return formatMoney(minor(amount), 'fr');
}

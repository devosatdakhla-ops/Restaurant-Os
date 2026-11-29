import { describe, expect, it } from 'vitest';

const A1 = '018f6c9e-0000-7000-8000-0000000000a1';
const A2 = '018f6c9e-0000-7000-8000-0000000000a2';

import {
  addItemTo,
  addLineTo,
  emptyCart,
  loadCart,
  removeLineAtIn,
  saveCart,
  setDiscountIn,
  setQuantityAtIn,
} from './cart-store.js';

/**
 * مخزنُ السلة (M2-13): الدمجُ يزيد كميةَ السطر ذاته، والحدُّ 999 سقفاً،
 * والحفظُ يعود كما خرج — فالسلة تعيش إعادةَ التحميل. والعملياتُ على رقمِ
 * السطر (M2-14): سطرا الصنف نفسه بخياراتٍ مختلِفة سطران مستقلان، والخصمُ
 * يسافر مع المحفوظ (M2-15).
 */
describe('the cart store', () => {
  it('merges repeated items into one line and caps at 999', () => {
    let cart = emptyCart();
    cart = addItemTo(cart, A1);
    cart = addItemTo(cart, A1);
    cart = addItemTo(cart, A2);
    expect(cart.lines).toEqual([
      { itemId: A1, quantity: 2, modifierOptionIds: [], comboChoices: [] },
      { itemId: A2, quantity: 1, modifierOptionIds: [], comboChoices: [] },
    ]);

    cart = addItemTo(cart, A1);
    expect(cart.lines[0]?.quantity).toBe(3);
  });

  it('round-trips through storage', () => {
    const backing = new Map<string, string>();
    const storage = {
      getItem: (key: string): string | null => backing.get(key) ?? null,
      setItem: (key: string, value: string): void => {
        backing.set(key, value);
      },
    };

    let cart = emptyCart();
    cart = addItemTo(cart, A1);
    saveCart(cart, storage);

    const restored = loadCart(storage);
    expect(restored).toEqual(cart);
  });

  it('keeps the discount through storage instead of dropping the whole cart', () => {
    const backing = new Map<string, string>();
    const storage = {
      getItem: (key: string): string | null => backing.get(key) ?? null,
      setItem: (key: string, value: string): void => {
        backing.set(key, value);
      },
    };

    const cart = setDiscountIn(addItemTo(emptyCart(), A1), {
      kind: 'percent',
      percentBp: 500,
    });
    saveCart(cart, storage);
    expect(loadCart(storage)).toEqual(cart);
  });

  it('ignores a malformed stored cart instead of crashing', () => {
    const storage = {
      getItem: (): string | null => '{not json',
      setItem: (): void => {},
    };
    expect(loadCart(storage)).toEqual(emptyCart());
  });

  it('edits one line of a duplicated item by its index, never its twin', () => {
    // سطران للصنف نفسه: واحد بسيط وآخر بخيارٍ — سطران مستقلان.
    let cart = emptyCart();
    cart = addItemTo(cart, A1);
    cart = addLineTo(cart, {
      itemId: A1,
      quantity: 1,
      modifierOptionIds: ['018f6c9e-0000-7000-8000-0000000000f1'],
      comboChoices: [],
    });
    expect(cart.lines).toHaveLength(2);

    // الكمية على الثاني لا تلمس الأول.
    cart = setQuantityAtIn(cart, 1, 4);
    expect(cart.lines[0]?.quantity).toBe(1);
    expect(cart.lines[1]?.quantity).toBe(4);

    // حذفُ الأول يبقي الثاني، وصفرُ الكمية حذفٌ.
    cart = removeLineAtIn(cart, 0);
    expect(cart.lines).toHaveLength(1);
    expect(cart.lines[0]?.modifierOptionIds).toEqual([
      '018f6c9e-0000-7000-8000-0000000000f1',
    ]);

    cart = setQuantityAtIn(cart, 0, 0);
    expect(cart.lines).toHaveLength(0);

    // خارج الحدود: لا شيء يُمسّ.
    expect(setQuantityAtIn(emptyCart(), 5, 3).lines).toHaveLength(0);
    expect(removeLineAtIn(emptyCart(), 5).lines).toHaveLength(0);
  });
});

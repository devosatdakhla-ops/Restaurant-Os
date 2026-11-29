import { describe, expect, it } from 'vitest';

import { AppError, ERROR_CODES } from '../errors.js';
import { minor } from '../money.js';
import type { CartInput } from '../schemas/cart.js';
import { priceCart } from './engine.js';
import type { CatalogSnapshot, SnapshotItem } from './snapshot.js';

/**
 * لقطة مطعم للتجربة: صنف بسيط، وصنف بخيارات بحدود، ووجبة بمجموعتين
 * (مشروب بلا ترقية وشراب بترقية، وتقديم بلا ترقية وسلطة بترقية)، وصنف
 * نافد، ومعدلان: 20% و10%، وتوصيل بلا ضريبة.
 */

const RATE20 = {
  taxRateId: '220e6f34-0000-4000-8000-000000000001',
  taxRateBp: 2000,
};
const RATE10 = {
  taxRateId: '220e6f34-0000-4000-8000-000000000002',
  taxRateBp: 1000,
};

const tea: SnapshotItem = {
  itemId: '330e6f34-0000-4000-8000-000000000001',
  name: { ar: 'شاي', fr: 'Thé' },
  type: 'simple',
  price: minor(1200),
  ...RATE20,
  stationId: null,
  prepSeconds: 120,
  isAvailable: true,
  modifierGroups: [],
  comboGroups: [],
};

const burger: SnapshotItem = {
  itemId: '330e6f34-0000-4000-8000-000000000002',
  name: { ar: 'برغر' },
  type: 'simple',
  price: minor(4500),
  ...RATE20,
  stationId: '440e6f34-0000-4000-8000-000000000001',
  prepSeconds: 480,
  isAvailable: true,
  modifierGroups: [
    {
      modifierGroupId: '550e6f34-0000-4000-8000-000000000001',
      name: { ar: 'إضافات' },
      minSelections: 1,
      maxSelections: 2,
      options: [
        {
          optionId: '660e6f34-0000-4000-8000-000000000001',
          name: { ar: 'جبن' },
          priceDelta: minor(300),
          stationId: null,
          isAvailable: true,
        },
        {
          optionId: '660e6f34-0000-4000-8000-000000000002',
          name: { ar: 'بيض' },
          priceDelta: minor(200),
          stationId: null,
          isAvailable: true,
        },
        {
          optionId: '660e6f34-0000-4000-8000-000000000003',
          name: { ar: 'حار' },
          priceDelta: minor(0),
          stationId: null,
          isAvailable: true,
        },
        {
          optionId: '660e6f34-0000-4000-8000-000000000004',
          name: { ar: 'خلطة إضافية' },
          priceDelta: minor(1500),
          stationId: null,
          isAvailable: false,
        },
      ],
    },
  ],
  comboGroups: [],
};

const comboMeal: SnapshotItem = {
  itemId: '330e6f34-0000-4000-8000-000000000003',
  name: { ar: 'وجبة الشوي' },
  type: 'combo',
  price: minor(5900),
  ...RATE10,
  stationId: '440e6f34-0000-4000-8000-000000000001',
  prepSeconds: 600,
  isAvailable: true,
  modifierGroups: [],
  comboGroups: [
    {
      comboGroupId: '770e6f34-0000-4000-8000-000000000001',
      name: { ar: 'المشروب' },
      defaultItemId: '330e6f34-0000-4000-8000-000000000011',
      choices: [
        {
          itemId: '330e6f34-0000-4000-8000-000000000011',
          name: { ar: 'مشروب غازي' },
          priceDelta: minor(0),
          stationId: null,
          isAvailable: true,
        },
        {
          itemId: '330e6f34-0000-4000-8000-000000000012',
          name: { ar: 'عصير برتقال' },
          priceDelta: minor(400),
          stationId: null,
          isAvailable: true,
        },
      ],
    },
    {
      comboGroupId: '770e6f34-0000-4000-8000-000000000002',
      name: { ar: 'التقديم' },
      defaultItemId: '330e6f34-0000-4000-8000-000000000021',
      choices: [
        {
          itemId: '330e6f34-0000-4000-8000-000000000021',
          name: { ar: 'بطاطس' },
          priceDelta: minor(0),
          // البطاطس على المقلاة، لا على عدّة الشوّاية التي تعدّ الوجبة (M1-4).
          stationId: '440e6f34-0000-4000-8000-000000000002',
          isAvailable: true,
        },
        {
          itemId: '330e6f34-0000-4000-8000-000000000022',
          name: { ar: 'سلطة' },
          priceDelta: minor(300),
          stationId: null,
          isAvailable: true,
        },
        {
          itemId: '330e6f34-0000-4000-8000-000000000023',
          name: { ar: 'شوربة' },
          priceDelta: minor(200),
          stationId: null,
          isAvailable: false,
        },
      ],
    },
  ],
};

const soldOutCake: SnapshotItem = {
  itemId: '330e6f34-0000-4000-8000-000000000004',
  name: { ar: 'كعكة' },
  type: 'simple',
  price: minor(1800),
  ...RATE10,
  stationId: null,
  prepSeconds: 60,
  isAvailable: false,
  modifierGroups: [],
  comboGroups: [],
};

const snapshot: CatalogSnapshot = {
  items: [tea, burger, comboMeal, soldOutCake],
  deliveryFeeName: { ar: 'أجرة التوصيل', fr: 'Livraison' },
  deliveryTaxRateId: RATE10.taxRateId,
  deliveryTaxRateBp: 0,
};

/** سطر سلة بسيط: صنف وكمية وما علق منها. */
function lineOf(overrides: {
  itemId: string;
  quantity?: number;
  modifierOptionIds?: string[];
  comboChoices?: Array<{ comboGroupId: string; itemId: string }>;
}): CartInput['lines'][number] {
  return {
    itemId: overrides.itemId,
    quantity: overrides.quantity ?? 1,
    modifierOptionIds: overrides.modifierOptionIds ?? [],
    comboChoices: overrides.comboChoices ?? [],
  };
}

/** يفشل بوضوح حين يرمي المحرك رمزاً غير المتوقع، أو لا يرمي أصلاً. */
function expectErrorCode(run: () => unknown, expectedCode: string): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(expectedCode);
    return;
  }
  throw new Error(`كان يجب أن يرمي ${expectedCode} ولم يرمِ شيئاً`);
}

describe('priceCart — التوسيع', () => {
  it('صنف بسيط: الضريبة تفصل عن الشامل والصافي زائد الضريبة هو الإجمالي', () => {
    const order = priceCart(
      {
        lines: [lineOf({ itemId: tea.itemId, quantity: 2 })],
        orderType: 'takeaway',
      },
      snapshot,
    );

    expect(order.lines).toHaveLength(1);
    const line = order.lines[0]!;
    // 2400 شاملة 20%: الصافي 2000 والضريبة 400.
    expect(line.grossMinor).toBe(2400);
    expect(line.netMinor).toBe(2000);
    expect(line.taxMinor).toBe(400);
    expect(order.totalMinor).toBe(2400);
    expect(order.quantityTotal).toBe(2);
    expect(order.prepSecondsMax).toBe(120);
  });

  it('خيارات المعدّلات ترفع سعر الوحدة، والمحطة والزمن من الصنف', () => {
    const order = priceCart(
      {
        lines: [
          lineOf({
            itemId: burger.itemId,
            modifierOptionIds: [
              '660e6f34-0000-4000-8000-000000000001',
              '660e6f34-0000-4000-8000-000000000002',
            ],
          }),
        ],
        orderType: 'takeaway',
      },
      snapshot,
    );
    // 4500 + جبن 300 + بيض 200 = 5000 شاملة 20%.
    const line = order.lines[0]!;
    expect(line.unitPriceMinor).toBe(5000);
    expect(line.netMinor + line.taxMinor).toBe(5000);
    expect(line.options).toHaveLength(2);
    // خيارات البرغر تعدّ على عدّة الصنف: محطتها هي محطة الصنف الأم (null).
    expect(line.options.every((option) => option.stationId === null)).toBe(
      true,
    );
    expect(line.stationId).toBe('440e6f34-0000-4000-8000-000000000001');
    expect(order.prepSecondsMax).toBe(480);
  });

  it('المجموعة الإلزامية الناقصة ترفض، والسقف المتجاوز يرفض، والخيار النافد يرفض', () => {
    const noSelection = (): unknown =>
      priceCart(
        { lines: [lineOf({ itemId: burger.itemId })], orderType: 'takeaway' },
        snapshot,
      );
    expectErrorCode(noSelection, ERROR_CODES.orderModifierRequired);

    const overMax = (): unknown =>
      priceCart(
        {
          lines: [
            lineOf({
              itemId: burger.itemId,
              modifierOptionIds: [
                '660e6f34-0000-4000-8000-000000000001',
                '660e6f34-0000-4000-8000-000000000002',
                '660e6f34-0000-4000-8000-000000000003',
              ],
            }),
          ],
          orderType: 'takeaway',
        },
        snapshot,
      );
    expectErrorCode(overMax, ERROR_CODES.orderModifierMaxExceeded);

    const soldOutOption = (): unknown =>
      priceCart(
        {
          lines: [
            lineOf({
              itemId: burger.itemId,
              modifierOptionIds: ['660e6f34-0000-4000-8000-000000000004'],
            }),
          ],
          orderType: 'takeaway',
        },
        snapshot,
      );
    expectErrorCode(soldOutOption, ERROR_CODES.orderItemUnavailable);
  });

  it('خيار من مجموعة صنف آخر مجهول لهذا الصنف', () => {
    // حار (مجموعة البرغر) على الشاي: لا مجموعة تحمله فمرفوض.
    const foreign = (): unknown =>
      priceCart(
        {
          lines: [
            lineOf({
              itemId: tea.itemId,
              modifierOptionIds: ['660e6f34-0000-4000-8000-000000000003'],
            }),
          ],
          orderType: 'takeaway',
        },
        snapshot,
      );
    expectErrorCode(foreign, ERROR_CODES.orderOptionUnknown);
  });

  it('الوجبة: الافتراضي يقام عند الإسهام، والترقية ترفع، والنافد في البدائل يرفض', () => {
    const byDefault = priceCart(
      { lines: [lineOf({ itemId: comboMeal.itemId })], orderType: 'takeaway' },
      snapshot,
    );
    const defaultLine = byDefault.lines[0]!;
    // 5900 + غازي 0 + بطاطس 0 = 5900 شاملة 10%.
    expect(defaultLine.unitPriceMinor).toBe(5900);
    expect(defaultLine.comboChoices.map((choice) => choice.name.ar)).toEqual([
      'مشروب غازي',
      'بطاطس',
    ]);
    // البديل يحمل عدّته: البطاطس على المقلاة، والمشروب على عدّة الوجبة.
    expect(defaultLine.comboChoices.map((choice) => choice.stationId)).toEqual([
      null,
      '440e6f34-0000-4000-8000-000000000002',
    ]);

    const upgraded = priceCart(
      {
        lines: [
          lineOf({
            itemId: comboMeal.itemId,
            comboChoices: [
              {
                comboGroupId: '770e6f34-0000-4000-8000-000000000001',
                itemId: '330e6f34-0000-4000-8000-000000000012',
              },
              {
                comboGroupId: '770e6f34-0000-4000-8000-000000000002',
                itemId: '330e6f34-0000-4000-8000-000000000022',
              },
            ],
          }),
        ],
        orderType: 'takeaway',
      },
      snapshot,
    );
    // 5900 + عصير 400 + سلطة 300 = 6600.
    expect(upgraded.lines[0]!.unitPriceMinor).toBe(6600);

    const soldOutChoice = (): unknown =>
      priceCart(
        {
          lines: [
            lineOf({
              itemId: comboMeal.itemId,
              comboChoices: [
                {
                  comboGroupId: '770e6f34-0000-4000-8000-000000000002',
                  itemId: '330e6f34-0000-4000-8000-000000000023',
                },
              ],
            }),
          ],
          orderType: 'takeaway',
        },
        snapshot,
      );
    expectErrorCode(soldOutChoice, ERROR_CODES.orderItemUnavailable);
  });

  it('اختيار الوجبة خارج بدائلها، أو على صنف بسيط، أو مرتين في مجموعة: رفض', () => {
    const notInGroup = (): unknown =>
      priceCart(
        {
          lines: [
            lineOf({
              itemId: comboMeal.itemId,
              comboChoices: [
                {
                  comboGroupId: '770e6f34-0000-4000-8000-000000000001',
                  itemId: tea.itemId,
                },
              ],
            }),
          ],
          orderType: 'takeaway',
        },
        snapshot,
      );
    expectErrorCode(notInGroup, ERROR_CODES.orderComboChoiceInvalid);

    const onSimple = (): unknown =>
      priceCart(
        {
          lines: [
            lineOf({
              itemId: tea.itemId,
              comboChoices: [
                {
                  comboGroupId: '770e6f34-0000-4000-8000-000000000001',
                  itemId: '330e6f34-0000-4000-8000-000000000011',
                },
              ],
            }),
          ],
          orderType: 'takeaway',
        },
        snapshot,
      );
    expectErrorCode(onSimple, ERROR_CODES.orderComboChoiceInvalid);

    const twiceInGroup = (): unknown =>
      priceCart(
        {
          lines: [
            lineOf({
              itemId: comboMeal.itemId,
              comboChoices: [
                {
                  comboGroupId: '770e6f34-0000-4000-8000-000000000001',
                  itemId: '330e6f34-0000-4000-8000-000000000011',
                },
                {
                  comboGroupId: '770e6f34-0000-4000-8000-000000000001',
                  itemId: '330e6f34-0000-4000-8000-000000000012',
                },
              ],
            }),
          ],
          orderType: 'takeaway',
        },
        snapshot,
      );
    expectErrorCode(twiceInGroup, ERROR_CODES.orderComboChoiceInvalid);
  });

  it('صنف مجهول ونافد وكمية غير موجبة: رفض بثوابت المجال', () => {
    const unknown = (): unknown =>
      priceCart(
        {
          lines: [lineOf({ itemId: '330e6f34-0000-4000-8000-000000000099' })],
          orderType: 'takeaway',
        },
        snapshot,
      );
    expectErrorCode(unknown, ERROR_CODES.orderItemUnknown);

    const soldOut = (): unknown =>
      priceCart(
        {
          lines: [lineOf({ itemId: soldOutCake.itemId })],
          orderType: 'takeaway',
        },
        snapshot,
      );
    expectErrorCode(soldOut, ERROR_CODES.orderItemUnavailable);

    for (const quantity of [0, -2, 1.5]) {
      const badQuantity = (): unknown =>
        priceCart(
          {
            lines: [lineOf({ itemId: tea.itemId, quantity })],
            orderType: 'takeaway',
          },
          snapshot,
        );
      expectErrorCode(badQuantity, ERROR_CODES.orderQuantityInvalid);
    }
  });

  it('أجرة التوصيل سطر بكلمات الفرع وضريبتها، وزمن التحضير لا يشملها', () => {
    const order = priceCart(
      {
        lines: [lineOf({ itemId: tea.itemId })],
        orderType: 'delivery',
        delivery: {
          name: 'عميل',
          phone: '0600000000',
          address: 'الشارع الأول',
          feeMinor: 1500,
        },
      },
      snapshot,
    );

    const deliveryLine = order.lines.find((row) => row.kind === 'delivery')!;
    expect(deliveryLine.name.ar).toBe('أجرة التوصيل');
    expect(deliveryLine.grossMinor).toBe(1500);
    expect(deliveryLine.taxMinor).toBe(0);
    expect(deliveryLine.stationId).toBeNull();
    // زمن الطلب أكبر زمن لأصنافه، والأجرة لا تساهم.
    expect(order.prepSecondsMax).toBe(120);
    expect(order.totalMinor).toBe(1200 + 1500);
  });

  it('خيار مكرر في السطر اختيارٌ واحد: التكرار ينهار ولا يضاعف السعر', () => {
    const order = priceCart(
      {
        lines: [
          lineOf({
            itemId: burger.itemId,
            modifierOptionIds: [
              '660e6f34-0000-4000-8000-000000000001',
              '660e6f34-0000-4000-8000-000000000001',
            ],
          }),
        ],
        orderType: 'takeaway',
      },
      snapshot,
    );
    // جبن مرتين في الطلب اختيار واحد: 4500 + 300 = 4800.
    expect(order.lines[0]!.unitPriceMinor).toBe(4800);
  });

  it('مجموعة بلا سقف تختار ما شئت من خياراتها، والمجموعة بلا اختيار ولا افتراضي ترفض', () => {
    const openTea: CatalogSnapshot = {
      ...snapshot,
      items: snapshot.items.map((item) =>
        item.itemId === tea.itemId
          ? {
              ...item,
              modifierGroups: [
                {
                  modifierGroupId: '550e6f34-0000-4000-8000-000000000002',
                  name: { ar: 'مرطبات' },
                  minSelections: 0,
                  maxSelections: null,
                  options: [
                    {
                      optionId: '660e6f34-0000-4000-8000-000000000011',
                      name: { ar: 'نعناع' },
                      priceDelta: minor(100),
                      stationId: null,
                      isAvailable: true,
                    },
                    {
                      optionId: '660e6f34-0000-4000-8000-000000000012',
                      name: { ar: 'ليمون' },
                      priceDelta: minor(100),
                      stationId: null,
                      isAvailable: true,
                    },
                  ],
                },
              ],
            }
          : item,
      ),
    };
    const both = priceCart(
      {
        lines: [
          lineOf({
            itemId: tea.itemId,
            modifierOptionIds: [
              '660e6f34-0000-4000-8000-000000000011',
              '660e6f34-0000-4000-8000-000000000012',
            ],
          }),
        ],
        orderType: 'takeaway',
      },
      openTea,
    );
    expect(both.lines[0]!.unitPriceMinor).toBe(1400);

    // ومجموعة وجبة أفقدت افتراضيها ولا اختيار معطى: رفض بثابته.
    const noDefault: CatalogSnapshot = {
      ...snapshot,
      items: snapshot.items.map((item) =>
        item.itemId === comboMeal.itemId
          ? {
              ...item,
              comboGroups: item.comboGroups.map((group) =>
                group.comboGroupId === '770e6f34-0000-4000-8000-000000000001'
                  ? { ...group, defaultItemId: null }
                  : group,
              ),
            }
          : item,
      ),
    };
    expectErrorCode(
      () =>
        priceCart(
          {
            lines: [lineOf({ itemId: comboMeal.itemId })],
            orderType: 'takeaway',
          },
          noDefault,
        ),
      ERROR_CODES.orderComboChoiceMissing,
    );
  });

  it('سعر سطر سالب بعد بدائل سالبة: رفض تحقق قبل أي حساب', () => {
    const underZero: CatalogSnapshot = {
      ...snapshot,
      items: [
        ...snapshot.items,
        {
          itemId: '330e6f34-0000-4000-8000-000000000005',
          name: { ar: 'عرض خاسر' },
          type: 'combo',
          price: minor(1000),
          taxRateId: RATE10.taxRateId,
          taxRateBp: 1000,
          stationId: null,
          prepSeconds: 0,
          isAvailable: true,
          modifierGroups: [],
          comboGroups: [
            {
              comboGroupId: '770e6f34-0000-4000-8000-000000000003',
              name: { ar: 'الإهداء' },
              defaultItemId: '330e6f34-0000-4000-8000-000000000031',
              choices: [
                {
                  itemId: '330e6f34-0000-4000-8000-000000000031',
                  name: { ar: 'وجبة كاملة مجاناً' },
                  priceDelta: minor(-2000),
                  stationId: null,
                  isAvailable: true,
                },
              ],
            },
          ],
        },
      ],
    };
    expectErrorCode(
      () =>
        priceCart(
          {
            lines: [lineOf({ itemId: '330e6f34-0000-4000-8000-000000000005' })],
            orderType: 'takeaway',
          },
          underZero,
        ),
      ERROR_CODES.validationFailed,
    );
  });
});

describe('priceCart — الخصم والتوزيع', () => {
  it('خصم مبلغ: يوزع بالتناسب ومجموع الحصص هو الخصم، والإجمالي ينقص به', () => {
    const order = priceCart(
      {
        lines: [
          lineOf({ itemId: tea.itemId, quantity: 1 }), // 1200
          lineOf({
            itemId: burger.itemId,
            modifierOptionIds: ['660e6f34-0000-4000-8000-000000000001'],
          }), // 4800
        ],
        orderType: 'takeaway',
        discount: { kind: 'amount', amountMinor: 600 },
      },
      snapshot,
    );

    expect(order.grossMinor).toBe(6000);
    expect(order.discountMinor).toBe(600);
    expect(order.totalMinor).toBe(5400);
    const shareSum = order.lines.reduce(
      (total, line) => total + line.discountMinor,
      0,
    );
    expect(shareSum).toBe(600);
    // شاملة الضريبة: صافي + ضريبة = الإجمالي بعد الخصم في كل سطر.
    for (const line of order.lines) {
      expect(line.netMinor + line.taxMinor).toBe(
        line.grossMinor - line.discountMinor,
      );
    }
  });

  it('خصم نسبة: على المجموع كله، والمجموع مطابق', () => {
    const order = priceCart(
      {
        lines: [lineOf({ itemId: tea.itemId, quantity: 5 })], // 6000
        orderType: 'takeaway',
        discount: { kind: 'percent', percentBp: 1500 },
      },
      snapshot,
    );
    // 15% من 6000 = 900.
    expect(order.discountMinor).toBe(900);
    expect(order.totalMinor).toBe(5100);
    expect(order.taxByRate).toHaveLength(1);
    expect(order.taxByRate[0]!.taxMinor).toBe(order.taxMinor);
  });

  it('خصم يفوق الإجمالي يرفض، والصفر يمر بلا أثر', () => {
    const overTotal = (): unknown =>
      priceCart(
        {
          lines: [lineOf({ itemId: tea.itemId })],
          orderType: 'takeaway',
          discount: { kind: 'amount', amountMinor: 9999 },
        },
        snapshot,
      );
    expectErrorCode(overTotal, ERROR_CODES.orderDiscountInvalid);

    const zero = priceCart(
      {
        lines: [lineOf({ itemId: tea.itemId })],
        orderType: 'takeaway',
        discount: { kind: 'amount', amountMinor: 0 },
      },
      snapshot,
    );
    expect(zero.discountMinor).toBe(0);
    expect(zero.totalMinor).toBe(1200);
  });

  it('ملخص كل معدل يجمع أسطاره: إجمالي وخصم وصافي وضريبة', () => {
    const order = priceCart(
      {
        lines: [
          lineOf({ itemId: tea.itemId, quantity: 2 }), // 20%: 2400
          lineOf({ itemId: comboMeal.itemId }), // 10%: 5900
        ],
        orderType: 'takeaway',
        discount: { kind: 'percent', percentBp: 1000 },
      },
      snapshot,
    );

    const byRate = Object.fromEntries(
      order.taxByRate.map((row) => [row.taxRateId, row]),
    );
    const rate20 = byRate[RATE20.taxRateId]!;
    const rate10 = byRate[RATE10.taxRateId]!;
    expect(rate20.grossMinor).toBe(2400);
    // 10% من 2400 = 240 خصمه.
    expect(rate20.discountMinor).toBe(240);
    expect(rate20.grossMinor - rate20.discountMinor).toBe(
      rate20.netMinor + rate20.taxMinor,
    );
    expect(rate10.grossMinor).toBe(5900);
    expect(rate10.discountMinor).toBe(590);
    expect(rate20.netMinor + rate10.netMinor).toBe(order.netMinor);
    expect(rate20.taxMinor + rate10.taxMinor).toBe(order.taxMinor);
  });
});

// ---------------------------------------------------------------------------
// الخاصية: 10,000 سلة عشوائية
// ---------------------------------------------------------------------------

/** مولد عشوائي مبذور، ليعيد الاختبار نفسه كل مرة. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RANDOM_ITEMS = [tea, burger, comboMeal];

function randomCart(random: () => number): CartInput {
  const lineCount = 1 + Math.floor(random() * 4);
  const lines: CartInput['lines'] = [];
  for (let index = 0; index < lineCount; index += 1) {
    const item = RANDOM_ITEMS[Math.floor(random() * RANDOM_ITEMS.length)]!;
    const quantity = 1 + Math.floor(random() * 5);
    const modifierOptionIds: string[] = [];
    for (const group of item.modifierGroups) {
      const available = group.options.filter((option) => option.isAvailable);
      const ceiling = group.maxSelections ?? available.length;
      const count =
        group.minSelections +
        Math.floor(
          random() *
            (Math.min(ceiling, available.length) - group.minSelections + 1),
        );
      const shuffled = [...available].sort(() => random() - 0.5);
      for (const option of shuffled.slice(0, count)) {
        modifierOptionIds.push(option.optionId);
      }
    }
    const comboChoices: CartInput['lines'][number]['comboChoices'] = [];
    for (const group of item.comboGroups) {
      if (random() < 0.7) {
        const available = group.choices.filter((choice) => choice.isAvailable);
        const choice = available[Math.floor(random() * available.length)]!;
        comboChoices.push({
          comboGroupId: group.comboGroupId,
          itemId: choice.itemId,
        });
      }
    }
    lines.push(
      lineOf({
        itemId: item.itemId,
        quantity,
        modifierOptionIds,
        comboChoices,
      }),
    );
  }

  const orderType: CartInput['orderType'] =
    random() < 0.2 ? 'delivery' : 'takeaway';
  return {
    lines,
    orderType,
    ...(orderType === 'delivery'
      ? {
          delivery: {
            name: 'عميل',
            phone: '06',
            address: 'عنوان',
            feeMinor: 500 + Math.floor(random() * 2000),
          },
        }
      : {}),
  };
}

describe('خاصية 10,000 سلة عشوائية', () => {
  it('الصافي زائد الضريبة يساوي الإجمالي، والأسطر تساوي الطلب، والخصم الموزع يساوي الخصم', () => {
    const random = mulberry32(20261128);
    let priced = 0;

    for (let iteration = 0; iteration < 10_000; iteration += 1) {
      const cart = randomCart(random);
      // خصم مبذور: أحياناً بلا خصم، وأحياناً نسبة أو مبلغاً ضمن الإجمالي.
      const grossProbe = priceCart(cart, snapshot);
      const withDiscount: CartInput = { ...cart };
      const roll = random();
      if (roll < 0.3) {
        withDiscount.discount = {
          kind: 'percent',
          percentBp: Math.floor(random() * 3001),
        };
      } else if (roll < 0.6) {
        const max = grossProbe.grossMinor;
        withDiscount.discount = {
          kind: 'amount',
          amountMinor: max === 0 ? 0 : Math.floor(random() * (max + 1)),
        };
      }

      const order = priceCart(withDiscount, snapshot);
      priced += 1;

      // 1) كل سطر: الصافي + الضريبة = الإجمالي بعد الخصم، ولا حصة سالبة.
      for (const line of order.lines) {
        if (
          line.netMinor + line.taxMinor !==
          line.grossMinor - line.discountMinor
        ) {
          throw new Error(`سطر غير مطابق في الدفعة ${iteration}`);
        }
        if (line.discountMinor < 0 || line.netMinor < 0) {
          throw new Error(`سطر سالب في الدفعة ${iteration}`);
        }
      }
      // 2) مجموع الأسطر يساوي الطلب.
      const lineGross = order.lines.reduce(
        (total, line) => total + line.grossMinor,
        0,
      );
      const lineDiscount = order.lines.reduce(
        (total, line) => total + line.discountMinor,
        0,
      );
      if (
        lineGross !== order.grossMinor ||
        lineDiscount !== order.discountMinor
      ) {
        throw new Error(`مجموع الأسطر لا يطابق الطلب في الدفعة ${iteration}`);
      }
      if (order.grossMinor - order.discountMinor !== order.totalMinor) {
        throw new Error(`الإجمالي بعد الخصم غير مطابق في الدفعة ${iteration}`);
      }
      if (order.netMinor + order.taxMinor !== order.totalMinor) {
        throw new Error(
          `الصافي زائد الضريبة لا يطابق الإجمالي في الدفعة ${iteration}`,
        );
      }
      // 3) ملخص المعدلات يجمع ما في الأسطر بالضبط.
      const summaryGross = order.taxByRate.reduce(
        (total, row) => total + row.grossMinor,
        0,
      );
      const summaryDiscount = order.taxByRate.reduce(
        (total, row) => total + row.discountMinor,
        0,
      );
      const summaryTax = order.taxByRate.reduce(
        (total, row) => total + row.taxMinor,
        0,
      );
      if (
        summaryGross !== order.grossMinor ||
        summaryDiscount !== order.discountMinor ||
        summaryTax !== order.taxMinor
      ) {
        throw new Error(`ملخص المعدلات لا يطابق في الدفعة ${iteration}`);
      }
    }

    expect(priced).toBe(10_000);
  });
});

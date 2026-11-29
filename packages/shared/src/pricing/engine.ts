import { AppError, ERROR_CODES } from '../errors.js';
import { type Minor, minor, sumMinors } from '../money.js';
import { roundRatioHalfUp } from '../rounding.js';
import type {
  CartComboChoiceInput,
  CartDiscountInput,
  CartInput,
  CartLineInput,
} from '../schemas/cart.js';
import type { BilingualNameDto } from '../schemas/catalog.js';
import { type LineTax, splitTaxInclusive } from '../tax/split-tax.js';
import type {
  CatalogSnapshot,
  SnapshotComboGroup,
  SnapshotItem,
  SnapshotModifierGroup,
} from './snapshot.js';

/**
 * محرك التسعير (M2-2)، الخطوات كما كتبتها الخطة §5.9 حرفاً بحرف: توسيع
 * الأسطر من لقطة الكتالوج، ثم توزيع خصم الطلب بالتناسب، ثم فصل الضريبة لكل
 * سطر، ثم المجاميع وملخص الضريبة لكل معدل.
 *
 * الأسعار شاملة الضريبة (§3.1): الخصم يوزع على الإجمالي الشامل ثم يفصل
 * الضريبة عن الصافي بسطرٍ سطراً، فتحقق دائماً ثلاثُ حقائق: صافي السطر +
 * ضريبته = إجماليه بعد الخصم، ومجموع الأسطر = إجمالي الطلب، ومجموع الخصم
 * الموزع = الخصم. التوزيع فيBigInt كله فلا نقطة عائمة في المال.
 *
 * الرفض قبل أي حفظ، بمفاتيح ثابتة في `ERROR_CODES`: كمية غير موجبة، صنف
 * مجهول أو نافد، مجموعة إلزامية ناقصة أو سقفٌ تجاوز، خيار خارج مجموعته،
 * اختيار وجبة خارج بدائلها، وخصم لا يلائم الإجمالي.
 */

/** سطر مسعّر: صنف ممدد أو أجرة توصيل، قبل الخصم وبعده وبضريبته. */
export interface PricedLine {
  kind: 'item' | 'delivery';
  /** معرف الصنف؛ أجرة التوصيل بلا صنف فـnull. */
  itemId: string | null;
  name: BilingualNameDto;
  quantity: number;
  /** سعر الوحدة بعد خياراته وبدائل وجبته، قبل الخصم وقبل الضرب في الكمية. */
  unitPriceMinor: Minor;
  /** سعر الوحدة × الكمية، قبل الخصم. */
  grossMinor: Minor;
  /** حصة السطر من خصم الطلب. */
  discountMinor: Minor;
  netMinor: Minor;
  taxMinor: Minor;
  taxRateId: string;
  taxRateBp: number;
  stationId: string | null;
  prepSeconds: number;
  /** خيارات السطر المختارة، بترتيب مجموعاتها ثم اختيارها. */
  options: Array<{
    modifierGroupId: string;
    optionId: string;
    name: BilingualNameDto;
    priceDelta: Minor;
    /** محطة الخيار أو null لعدّة الصنف؛ بها يوجَّه السطر إلى عدّة المطبخ (M2-7). */
    stationId: string | null;
  }>;
  /** بدائل الوجبة المختارة أو الافتراضية، بترتيب مجموعاتها. */
  comboChoices: Array<{
    comboGroupId: string;
    itemId: string;
    name: BilingualNameDto;
    priceDelta: Minor;
    /** محطة إعداد البديل أو null لعدّة الصنف الأم. */
    stationId: string | null;
  }>;
}

/** ملخص ضريبة معدل واحد: ما مرّ به من الأسطر كلها. */
export interface TaxRateSummary {
  taxRateId: string;
  taxRateBp: number;
  grossMinor: Minor;
  discountMinor: Minor;
  netMinor: Minor;
  taxMinor: Minor;
}

/** الطلب المسعّر كاملاً: الأسطر والمجاميع وملخص المعدلات وأكبر زمن تحضير. */
export interface PricedOrder {
  lines: PricedLine[];
  grossMinor: Minor;
  discountMinor: Minor;
  netMinor: Minor;
  taxMinor: Minor;
  totalMinor: Minor;
  quantityTotal: number;
  /** الزمن القياسي للطلب: أكبر زمن لأصنافه (M2-4). */
  prepSecondsMax: number;
  taxByRate: TaxRateSummary[];
}

/** توسيع سطر صنف واحد: تحقق وترقيع سعر الوحدة من اللقطة. */
interface ExpandedLine {
  line: CartLineInput;
  item: SnapshotItem;
  unitPriceMinor: Minor;
  options: PricedLine['options'];
  comboChoices: PricedLine['comboChoices'];
}

function itemOf(snapshot: CatalogSnapshot, itemId: string): SnapshotItem {
  const item = snapshot.items.find((row) => row.itemId === itemId);
  if (item === undefined) {
    throw new AppError(
      ERROR_CODES.orderItemUnknown,
      'The item is not in the branch snapshot',
      {
        details: { itemId },
      },
    );
  }
  return item;
}

function assertQuantity(quantity: number): void {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new AppError(
      ERROR_CODES.orderQuantityInvalid,
      'A line quantity is at least one',
      {
        details: { quantity },
      },
    );
  }
}

/** خيارات السطر: كل خيار في مجموعة الصنف، والحدود محفوظة، والإلزامي مكتمل. */
function resolveOptions(
  item: SnapshotItem,
  optionIds: readonly string[],
): PricedLine['options'] {
  // الاختيار مجموعة لا قائمة: التكرار ينهار ولا يضاعف سعر الخيار.
  const uniqueIds = [...new Set(optionIds)];
  const chosen: PricedLine['options'] = [];
  for (const group of item.modifierGroups) {
    const groupOptionIds = uniqueIds.filter((optionId) =>
      group.options.some((option) => option.optionId === optionId),
    );
    const selected = groupOptionIds.map((optionId) => {
      // الفلترة فوق تضمن أن الخيار من هذه المجموعة.
      const option = group.options.find((row) => row.optionId === optionId)!;
      if (!option.isAvailable) {
        throw new AppError(
          ERROR_CODES.orderItemUnavailable,
          'The option is sold out',
          {
            details: { optionId },
          },
        );
      }
      return option;
    });

    if (selected.length < group.minSelections) {
      throw new AppError(
        ERROR_CODES.orderModifierRequired,
        'A required modifier group is missing selections',
        {
          details: {
            modifierGroupId: group.modifierGroupId,
            minSelections: group.minSelections,
            selected: selected.length,
          },
        },
      );
    }
    if (group.maxSelections !== null && selected.length > group.maxSelections) {
      throw new AppError(
        ERROR_CODES.orderModifierMaxExceeded,
        'The modifier group selections pass its ceiling',
        {
          details: {
            modifierGroupId: group.modifierGroupId,
            maxSelections: group.maxSelections,
            selected: selected.length,
          },
        },
      );
    }
    for (const option of selected) {
      chosen.push({
        modifierGroupId: group.modifierGroupId,
        optionId: option.optionId,
        name: option.name,
        priceDelta: option.priceDelta,
        stationId: option.stationId,
      });
    }
  }

  // خيارٌ لا ينتمي لأي مجموعة من مجموعات الصنف: رفض بثابته.
  const knownOptionIds = new Set(
    item.modifierGroups.flatMap((group: SnapshotModifierGroup) =>
      group.options.map((option) => option.optionId),
    ),
  );
  for (const optionId of uniqueIds) {
    if (!knownOptionIds.has(optionId)) {
      throw new AppError(
        ERROR_CODES.orderOptionUnknown,
        'The option does not belong to any group of this item',
        { details: { itemId: item.itemId, optionId } },
      );
    }
  }
  return chosen;
}

/** بدائل الوجبة: لكل مجموعة اختيارٌ واحد — مختاراً أو افتراضياً. */
function resolveComboChoices(
  item: SnapshotItem,
  choices: readonly CartComboChoiceInput[],
): PricedLine['comboChoices'] {
  if (item.type !== 'combo' && choices.length > 0) {
    throw new AppError(
      ERROR_CODES.orderComboChoiceInvalid,
      'Combo choices belong to a combo item',
      { details: { itemId: item.itemId } },
    );
  }

  const resolved: PricedLine['comboChoices'] = [];
  for (const group of item.comboGroups) {
    const given = choices.filter(
      (choice) => choice.comboGroupId === group.comboGroupId,
    );
    if (given.length > 1) {
      throw new AppError(
        ERROR_CODES.orderComboChoiceInvalid,
        'One combo group takes one choice',
        {
          details: { comboGroupId: group.comboGroupId, given: given.length },
        },
      );
    }
    const givenChoice = given[0];
    const picked =
      givenChoice === undefined
        ? pickDefault(group, item.itemId)
        : pickChoice(group, givenChoice.itemId, item.itemId);

    if (!picked.isAvailable) {
      throw new AppError(
        ERROR_CODES.orderItemUnavailable,
        'The combo choice is sold out',
        {
          details: { comboGroupId: group.comboGroupId, itemId: picked.itemId },
        },
      );
    }
    resolved.push({
      comboGroupId: group.comboGroupId,
      itemId: picked.itemId,
      name: picked.name,
      priceDelta: picked.priceDelta,
      stationId: picked.stationId,
    });
  }
  return resolved;
}

function pickChoice(
  group: SnapshotComboGroup,
  itemId: string,
  comboItemId: string,
): SnapshotComboGroup['choices'][number] {
  const choice = group.choices.find((row) => row.itemId === itemId);
  if (choice === undefined) {
    throw new AppError(
      ERROR_CODES.orderComboChoiceInvalid,
      'The combo choice is not one of the group alternatives',
      { details: { comboGroupId: group.comboGroupId, itemId, comboItemId } },
    );
  }
  return choice;
}

function pickDefault(
  group: SnapshotComboGroup,
  comboItemId: string,
): SnapshotComboGroup['choices'][number] {
  if (group.defaultItemId !== null) {
    const byDefault = group.choices.find(
      (row) => row.itemId === group.defaultItemId,
    );
    if (byDefault !== undefined) {
      return byDefault;
    }
  }
  throw new AppError(
    ERROR_CODES.orderComboChoiceMissing,
    'The combo group has no choice and no default',
    { details: { comboGroupId: group.comboGroupId, comboItemId } },
  );
}

function expandLine(
  line: CartLineInput,
  snapshot: CatalogSnapshot,
): ExpandedLine {
  assertQuantity(line.quantity);
  const item = itemOf(snapshot, line.itemId);
  if (!item.isAvailable) {
    throw new AppError(
      ERROR_CODES.orderItemUnavailable,
      'The item is sold out',
      {
        details: { itemId: item.itemId },
      },
    );
  }

  const options = resolveOptions(item, line.modifierOptionIds);
  const comboChoices = resolveComboChoices(item, line.comboChoices);

  const deltas = sumMinors([
    ...options.map((option) => option.priceDelta),
    ...comboChoices.map((choice) => choice.priceDelta),
  ]);
  const unitPriceMinor = minor(item.price + deltas);
  if (unitPriceMinor < 0) {
    throw new AppError(
      ERROR_CODES.validationFailed,
      'The item price with its options and choices is negative',
      { details: { itemId: item.itemId, unitPriceMinor } },
    );
  }

  return { line, item, unitPriceMinor, options, comboChoices };
}

/** حساب الخصم المطلوب من الإجمالي: نسبة تقرّب، أو مبلغاً لا يفوق الإجمالي. */
function discountOf(
  grossMinor: Minor,
  discount: CartDiscountInput | undefined,
): Minor {
  if (discount === undefined) {
    return minor(0);
  }
  if (discount.kind === 'percent') {
    return minor(roundRatioHalfUp(grossMinor * discount.percentBp, 10_000));
  }
  if (discount.amountMinor > grossMinor) {
    throw new AppError(
      ERROR_CODES.orderDiscountInvalid,
      'The discount passes the order total',
      {
        details: { amountMinor: discount.amountMinor, grossMinor },
      },
    );
  }
  return minor(discount.amountMinor);
}

/**
 * توزيع الخصم على الأسطر بالتناسب، بأسلوب الباقي الأكبر: حصة كل سطر بأكمل
 * الأعداد (BigInt)، والكسور المتبقية توزع بالتقسيط الأكبر أولاً ثم بالترتيب —
 * فمجموع الحصص هو الخصم حرفاً بحرف، ولا حصة سالبة ولا سطر ظالم.
 */
function distributeDiscount(
  grossByLine: readonly Minor[],
  discount: Minor,
): number[] {
  const shares: number[] = grossByLine.map(() => 0);
  if (discount === 0 || grossByLine.length === 0) {
    return shares;
  }
  const total = BigInt(sumMinors(grossByLine));
  const discountBig = BigInt(discount);

  interface Remainder {
    index: number;
    floor: bigint;
    fraction: bigint;
  }
  const parts: Remainder[] = grossByLine.map((gross, index) => {
    const scaled = BigInt(gross) * discountBig;
    return { index, floor: scaled / total, fraction: scaled % total };
  });

  let undistributed = discountBig;
  for (const part of parts) {
    shares[part.index] = Number(part.floor);
    undistributed -= part.floor;
  }
  const byLargestFraction = [...parts].sort((a, b) =>
    b.fraction > a.fraction
      ? 1
      : b.fraction < a.fraction
        ? -1
        : a.index - b.index,
  );
  for (const part of byLargestFraction) {
    if (undistributed <= 0n) {
      break;
    }
    shares[part.index] = (shares[part.index] ?? 0) + 1;
    undistributed -= 1n;
  }
  return shares;
}

function lineTaxOf(grossAfterDiscount: number, rateBp: number): LineTax {
  return splitTaxInclusive(minor(grossAfterDiscount), rateBp);
}

/**
 * يسعّر السلة كاملة من اللقطة: توسيعاً ثم توزيعاً ثم فصل ضريبة ثم مجاميع.
 * الدالة النقية التي يخدم بها الخادم `quote` و`place`، وتعرض بها الواجهة
 * معاينتها الفورية.
 */
export function priceCart(
  cart: CartInput,
  snapshot: CatalogSnapshot,
): PricedOrder {
  const expanded = cart.lines.map((line) => expandLine(line, snapshot));

  const itemLines: PricedLine[] = expanded.map(
    ({ line, item, unitPriceMinor, options, comboChoices }) => ({
      kind: 'item',
      itemId: item.itemId,
      name: item.name,
      quantity: line.quantity,
      unitPriceMinor,
      grossMinor: minor(unitPriceMinor * line.quantity),
      discountMinor: minor(0),
      netMinor: minor(0),
      taxMinor: minor(0),
      taxRateId: item.taxRateId,
      taxRateBp: item.taxRateBp,
      stationId: item.stationId,
      prepSeconds: item.prepSeconds,
      options,
      comboChoices,
    }),
  );

  if (cart.orderType === 'delivery' && cart.delivery !== undefined) {
    // أجرة التوصيل قرار الفرع: بلا اسمٍ ولا معدلٍ في اللقطة لا توصيل يسعّر.
    if (
      snapshot.deliveryFeeName === undefined ||
      snapshot.deliveryTaxRateId === undefined ||
      snapshot.deliveryTaxRateBp === undefined
    ) {
      throw new AppError(
        ERROR_CODES.orderDeliveryRateMissing,
        'The branch has no delivery tax rate to price the delivery fee',
        { details: { orderType: cart.orderType } },
      );
    }
    const deliveryFeeName = snapshot.deliveryFeeName;
    const deliveryTaxRateId = snapshot.deliveryTaxRateId;
    const deliveryTaxRateBp = snapshot.deliveryTaxRateBp;
    itemLines.push({
      kind: 'delivery',
      itemId: null,
      name: deliveryFeeName,
      quantity: 1,
      unitPriceMinor: minor(cart.delivery.feeMinor),
      grossMinor: minor(cart.delivery.feeMinor),
      discountMinor: minor(0),
      netMinor: minor(0),
      taxMinor: minor(0),
      taxRateId: deliveryTaxRateId,
      taxRateBp: deliveryTaxRateBp,
      stationId: null,
      prepSeconds: 0,
      options: [],
      comboChoices: [],
    });
  }

  const grossMinor = sumMinors(itemLines.map((line) => line.grossMinor));
  const discountMinor = discountOf(grossMinor, cart.discount);
  const shares = distributeDiscount(
    itemLines.map((line) => line.grossMinor),
    discountMinor,
  );

  const summary = new Map<string, TaxRateSummary>();
  let netTotal = 0;
  let taxTotal = 0;
  itemLines.forEach((line, index) => {
    const grossAfterDiscount = line.grossMinor - shares[index]!;
    const { net, tax } = lineTaxOf(grossAfterDiscount, line.taxRateBp);
    line.discountMinor = minor(shares[index]!);
    line.netMinor = net;
    line.taxMinor = tax;
    netTotal += net;
    taxTotal += tax;

    const bucket = summary.get(line.taxRateId) ?? {
      taxRateId: line.taxRateId,
      taxRateBp: line.taxRateBp,
      grossMinor: minor(0),
      discountMinor: minor(0),
      netMinor: minor(0),
      taxMinor: minor(0),
    };
    bucket.grossMinor = minor(bucket.grossMinor + line.grossMinor);
    bucket.discountMinor = minor(bucket.discountMinor + shares[index]!);
    bucket.netMinor = minor(bucket.netMinor + net);
    bucket.taxMinor = minor(bucket.taxMinor + tax);
    summary.set(line.taxRateId, bucket);
  });

  return {
    lines: itemLines,
    grossMinor,
    discountMinor,
    netMinor: minor(netTotal),
    taxMinor: minor(taxTotal),
    // الصافي زائد الضريبة هو الإجمالي الذي دفعه العميل، لا جمعٌ أُعيد ترتيبه.
    totalMinor: minor(grossMinor - discountMinor),
    quantityTotal: itemLines.reduce((total, line) => total + line.quantity, 0),
    prepSecondsMax: itemLines.reduce(
      (max, line) => Math.max(max, line.prepSeconds),
      0,
    ),
    taxByRate: [...summary.values()],
  };
}

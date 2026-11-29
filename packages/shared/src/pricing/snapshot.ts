import type { Minor } from '../money.js';
import type { BilingualNameDto } from '../schemas/catalog.js';

/**
 * لقطة الكتالوج التي يسألها محرك التسعير (§5.9): الخادم يجمعها مرة واحدة لكل
 * طلب من صفوف نشطة، والواجهة تبنيها من جواب المنيو، والدالة النقية نفسها
 * تسعّر للاثنين. اللقطة تحمل الحقائق فقط: أسماء وأسعاراً ومعدلات وحدود
 * المجموعات وعلم التوفر — لا معرّفات جداول ولا ظلال.
 */

/** خيار معدّل واحد في لقطة الصنف. */
export interface SnapshotModifierOption {
  optionId: string;
  name: BilingualNameDto;
  /** ما يزيد على سعر الصنف: بالسنتيم، ويجوز أن يكون سالباً («بدون» أرخص). */
  priceDelta: Minor;
  /**
   * محطة الخيار إن كانت تُعدّ على عدّة غير عدّة الصنف (M1-4): «البطاطس» على
   * المقلاة والسندويش على الشوّاية. null يعني عدّة الصنف نفسها.
   */
  stationId: string | null;
  isAvailable: boolean;
}

/** مجموعة معدّلات على الصنف: السؤال وحدوده وخياراته. */
export interface SnapshotModifierGroup {
  modifierGroupId: string;
  name: BilingualNameDto;
  /** أدنى اختيارات إلزامية: صفر لمجموعة اختيارية. */
  minSelections: number;
  /** أقصى اختيارات؛ null بلا سقف. */
  maxSelections: number | null;
  options: SnapshotModifierOption[];
}

/** بديل في مجموعة وجبة: صنف وسعر ترقية. */
export interface SnapshotComboChoice {
  itemId: string;
  name: BilingualNameDto;
  priceDelta: Minor;
  /** محطة إعداد البديل، أو null لعدّة الصنف الأم. */
  stationId: string | null;
  isAvailable: boolean;
}

/** مجموعة مكوّنات في وجبة: البدائل، وواحدٌ منها هو الافتراضي. */
export interface SnapshotComboGroup {
  comboGroupId: string;
  name: BilingualNameDto;
  choices: SnapshotComboChoice[];
  /** ما يقامه المحرك حين لا يختار الكاشير؛ null بلا افتراضي معرَّف. */
  defaultItemId: string | null;
}

/** صنف في اللقطة: بسيط أو وجبة، بأسعاره ومعدله ومحطته وزمنه وعلم توفره. */
export interface SnapshotItem {
  itemId: string;
  name: BilingualNameDto;
  type: 'simple' | 'combo';
  price: Minor;
  taxRateId: string;
  taxRateBp: number;
  stationId: string | null;
  prepSeconds: number;
  /** نافدٌ لا يسعّر: تبديل «نفد» (M2-9) يرفعه ويخفضه. */
  isAvailable: boolean;
  modifierGroups: SnapshotModifierGroup[];
  comboGroups: SnapshotComboGroup[];
}

/**
 * لقطة فرع كاملة لطلب واحد. حقول أجرة التوصيل قرار الفرع (§5.9): معدلها
 * المعدلُ الافتراضي للفرع، واسمها ثنائي اللغة ليحملها سطر الفاتورة كما يحمل
 * اسم صنف. فرعٌ لم يقرّ بعد لا يحملها، وطلب توصيلٍ في هذا الفرع يرفض بثابت
 * `order.delivery_rate_missing` — فالتوصيل يحتاج قرار الفرع أولاً.
 */
export interface CatalogSnapshot {
  items: SnapshotItem[];
  deliveryFeeName?: BilingualNameDto;
  deliveryTaxRateId?: string;
  deliveryTaxRateBp?: number;
}

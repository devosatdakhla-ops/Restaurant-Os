import { formatMoney } from '@ros/shared/format-money';
import { minor } from '@ros/shared/money';

import { concatCommands, cut, init, raster } from '../encoder.js';
import { type PlannedReceipt, type ReceiptDraw } from '../layout.js';
import {
  canvasMeasurer,
  drawPlanned,
  drawPlannedWithPng,
  RECEIPT_WIDTH_80MM,
} from '../raster.js';

/**
 * قالبا تقريرَي الوردية (M3-5): X لمحةٌ حية، وZ المحفوظُ الذي لا يُعاد —
 * كلاهما بخطوات §5.11 الثلاث كما الفاتورة: تخطيطٌ نقيٌّ بلا canvas، ثم
 * لوحةٌ بخطٍّ عربي محلي، ثم ترميز ESC/POS. الأرقامُ كلُّها من التقرير
 * الذي يجيب به الخادم (`ShiftZReportJson`) — لا حسابَ في القالب، ولا نصَّ
 * مبيعاً فيه: القالبُ يرسم ما جاءه حرفاً.
 *
 * باللغتين كما تشترط المهمة: العربية قاعدةُ اليمين والفرنسية قاعدةُ
 * اليسار، والمبالغُ بالسنتيم تُنسّق بمنسّق الشاشات نفسِه.
 */

export interface ShiftReportPrintData {
  lang: 'ar' | 'fr';
  /** X لمحةٌ بلا جرد، وZ مخطوطُ الإغلاق بعدله. */
  kind: 'x' | 'z';
  branchName: string;
  deviceName?: string;
  openedAt: string;
  closedAt: string | null;
  // المبيعات بدفتر الطلبات، كما جاءت من التقرير.
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  taxMinor: number;
  totalMinor: number;
  refundedMinor: number;
  /** المقبوض لكل طريقة، بأسماء الأنواع الثلاثة المثبتة. */
  collectedByKind: Record<string, number>;
  /** ملخصُ المعدلات بنسبها كما قرأها الطلبات. */
  taxByRate: Array<{ taxRateBp: number; netMinor: number; taxMinor: number }>;
  orderCount: number;
  // حسابُ الدرج.
  openingFloatMinor: number;
  cashInMinor: number;
  cashOutMinor: number;
  expectedCashMinor: number;
  /** جردُ الإغلاق والفرق: X يجيب بلا جردٍ أبداً، والإغلاقُ القسري كذلك. */
  countedByKind: Record<string, number> | null;
  varianceMinor: number | null;
}

export interface ShiftReportRenderOptions {
  /** 576 لورقة 80 مم، و384 لورقة 58 مم. */
  widthDots?: number;
}

/** تسميات القالب باللغتين، كما جاء في مخطط الفاتورة. */
const LABELS = {
  ar: {
    titleX: 'تقرير X',
    titleZ: 'تقرير Z',
    opened: 'الافتتاح',
    closed: 'الإغلاق',
    closedForced: 'إغلاق قسري',
    sales: 'المبيعات',
    gross: 'قبل الخصم',
    discount: 'الخصم',
    net: 'الصافي',
    vat: 'ض.ق.م',
    total: 'المجموع',
    refunded: 'المسترجع',
    orders: 'عدد الطلبات',
    drawer: 'الدرج',
    float: 'الافتتاحي',
    cashIn: 'المضاف',
    cashOut: 'المصروف',
    collected: 'المقبوض',
    expected: 'المتوقع',
    counted: 'المعدود',
    variance: 'الفرق',
    kinds: { cash: 'نقداً', card: 'بطاقة', other: 'أخرى' } as Record<
      string,
      string
    >,
  },
  fr: {
    titleX: 'Rapport X',
    titleZ: 'Rapport Z',
    opened: 'Ouverture',
    closed: 'Clôture',
    closedForced: 'Clôture forcée',
    sales: 'Réalisations',
    gross: 'Brut',
    discount: 'Remise',
    net: 'HT',
    vat: 'TVA',
    total: 'TOTAL',
    refunded: 'Remboursé',
    orders: 'Nb tickets',
    drawer: 'Caisse',
    float: 'Fond',
    cashIn: 'Entrées',
    cashOut: 'Sorties',
    collected: 'Encaissé',
    expected: 'Théorique',
    counted: 'Compté',
    variance: 'Écart',
    kinds: { cash: 'Espèces', card: 'Carte', other: 'Autre' } as Record<
      string,
      string
    >,
  },
} as const;

const SIZE = { title: 30, body: 23, small: 19, total: 27 } as const;
const MARGIN = 16;
const LINE_GAP = 8;

/** يخطط تقريرَ الوردية كاملاً: أقسامُه الثلاثة كما خُططت الفاتورة. */
export function planShiftReport(
  data: ShiftReportPrintData,
  options: {
    widthDots: number;
    measure: (text: string, size: number, bold: boolean) => number;
  },
): PlannedReceipt {
  const labels = LABELS[data.lang];
  const rtl = data.lang === 'ar';
  const { widthDots, measure } = options;
  const inner = widthDots - MARGIN * 2;
  const draws: ReceiptDraw[] = [];
  let y = MARGIN;

  const beginAnchor = (): { align: 'left' | 'right'; x: number } =>
    rtl
      ? { align: 'right', x: widthDots - MARGIN }
      : { align: 'left', x: MARGIN };
  const endAnchor = (): { align: 'left' | 'right'; x: number } =>
    rtl
      ? { align: 'left', x: MARGIN }
      : { align: 'right', x: widthDots - MARGIN };

  const textAt = (
    value: string,
    anchor: { align: 'left' | 'right' | 'center'; x: number },
    size: number,
    bold = false,
  ): void => {
    draws.push({
      kind: 'text',
      text: value,
      x: anchor.x,
      y,
      size,
      bold,
      align: anchor.align,
    });
  };
  const rule = (): void => {
    y += LINE_GAP;
    draws.push({ kind: 'rule', y });
    y += LINE_GAP + 10;
  };
  const advance = (size: number): void => {
    y += Math.ceil(size * 1.45);
  };
  const centered = (value: string, size: number, bold = false): void => {
    const words = value.split(/\s+/).filter((word) => word.length > 0);
    let line = '';
    const flush = (): void => {
      if (line.length > 0) {
        textAt(line, { align: 'center', x: widthDots / 2 }, size, bold);
        advance(size);
        line = '';
      }
    };
    for (const word of words) {
      const candidate = line.length === 0 ? word : `${line} ${word}`;
      if (measure(candidate, size, bold) <= inner) {
        line = candidate;
        continue;
      }
      flush();
      line = word;
    }
    flush();
  };
  const twoSides = (
    begin: string,
    end: string,
    size: number,
    bold = false,
  ): void => {
    if (measure(begin, size, bold) + measure(end, size, bold) + 16 > inner) {
      textAt(begin, beginAnchor(), size, bold);
      advance(size);
      textAt(end, endAnchor(), size, bold);
      advance(size);
      return;
    }
    textAt(begin, beginAnchor(), size, bold);
    textAt(end, endAnchor(), size, bold);
    advance(size);
  };

  // ------------------------------------------------------------------
  // الترويسة: العنوان، والفرع، والجهاز، ونافذة التقرير
  // ------------------------------------------------------------------
  centered(data.kind === 'x' ? labels.titleX : labels.titleZ, SIZE.title, true);
  centered(data.branchName, SIZE.body);
  if (data.deviceName !== undefined && data.deviceName !== '') {
    centered(data.deviceName, SIZE.small);
  }
  twoSides(labels.opened, formatDate(data.openedAt), SIZE.small);
  if (data.closedAt !== null) {
    twoSides(labels.closed, formatDate(data.closedAt), SIZE.small);
  }
  rule();

  // ------------------------------------------------------------------
  // المبيعات: من الدفتر، والخصمُ ضمنه، والمسترجعُ تعديلٌ بعده
  // ------------------------------------------------------------------
  centered(labels.sales, SIZE.small, true);
  twoSides(labels.gross, money(data.grossMinor), SIZE.body);
  if (data.discountMinor > 0) {
    twoSides(labels.discount, `-${money(data.discountMinor)}`, SIZE.body);
  }
  twoSides(labels.net, money(data.netMinor), SIZE.body);
  for (const rate of data.taxByRate) {
    twoSides(
      labels.vat,
      `${rate.taxRateBp / 100}% · ${money(rate.taxMinor)}`,
      SIZE.small,
    );
  }
  twoSides(labels.refunded, `-${money(data.refundedMinor)}`, SIZE.body);
  twoSides(labels.orders, String(data.orderCount), SIZE.small);
  twoSides(labels.total, money(data.totalMinor), SIZE.total, true);
  rule();

  // ------------------------------------------------------------------
  // المقبوض لكل طريقة، بحسابِ الدرج
  // ------------------------------------------------------------------
  centered(labels.drawer, SIZE.small, true);
  for (const [kind, amount] of Object.entries(data.collectedByKind)) {
    if (amount === 0) {
      continue;
    }
    twoSides(
      `${labels.collected} (${labels.kinds[kind] ?? kind})`,
      money(amount),
      SIZE.body,
    );
  }
  twoSides(labels.float, money(data.openingFloatMinor), SIZE.body);
  if (data.cashInMinor > 0) {
    twoSides(labels.cashIn, money(data.cashInMinor), SIZE.body);
  }
  if (data.cashOutMinor > 0) {
    twoSides(labels.cashOut, `-${money(data.cashOutMinor)}`, SIZE.body);
  }
  twoSides(labels.expected, money(data.expectedCashMinor), SIZE.body, true);

  // ------------------------------------------------------------------
  // الجردُ والفرق: Z الحقيقيُّ وحده، فلا جردَ في X ولا في الإغلاق القسري
  // ------------------------------------------------------------------
  if (data.countedByKind !== null) {
    rule();
    for (const [kind, amount] of Object.entries(data.countedByKind)) {
      twoSides(
        `${labels.counted} (${labels.kinds[kind] ?? kind})`,
        money(amount),
        SIZE.body,
      );
    }
    if (data.varianceMinor !== null) {
      const sign =
        data.varianceMinor > 0 ? '+' : data.varianceMinor < 0 ? '-' : '';
      twoSides(
        labels.variance,
        `${sign}${money(Math.abs(data.varianceMinor))}`,
        SIZE.total,
        true,
      );
    }
  }

  return { widthDots, heightDots: y + MARGIN, draws };
}

/** بايتات الطابعة الكاملة لتقرير الوردية: تهيئة، صورة، قطع. */
export function shiftReportEscposBytes(
  data: ShiftReportPrintData,
  options: ShiftReportRenderOptions = {},
): Uint8Array {
  const planned = planShiftReport(data, {
    widthDots: options.widthDots ?? RECEIPT_WIDTH_80MM,
    measure: canvasMeasurer,
  });
  return concatCommands(init(), raster(drawPlanned(planned)), cut());
}

/** نقطيةُ التقرير وصورتُه الملونة للمراجعة بالعين (لقطات الاختبار). */
export function shiftReportWithPng(
  data: ShiftReportPrintData,
  options: ShiftReportRenderOptions = {},
): { bitmap: ReturnType<typeof drawPlanned>; png: Uint8Array } {
  const planned = planShiftReport(data, {
    widthDots: options.widthDots ?? RECEIPT_WIDTH_80MM,
    measure: canvasMeasurer,
  });
  return drawPlannedWithPng(planned);
}

/** المبالغ بمنسّق الشاشات: الدرهم بالتنسيق المغربي، لا رقمٌ عائم. */
function money(amount: number): string {
  if (!Number.isSafeInteger(amount)) {
    throw new Error(
      `A shift report amount must be a safe integer of centimes, got ${amount}`,
    );
  }
  return formatMoney(minor(amount), 'fr');
}

/** التاريخ كما تقرأه الورقة: سنة شهر يوم ثم الساعة، بأرقام غربية. */
function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`The shift report date is not an ISO instant: ${iso}`);
  }
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

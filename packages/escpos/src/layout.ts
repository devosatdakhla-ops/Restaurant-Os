import { formatMoney } from '@ros/shared/format-money';
import { minor } from '@ros/shared/money';

/**
 * مخطط الفاتورة (M2-11): يحوّل سجل الطلب إلى عناصر رسمٍ بمواضعها على لوحة
 * بالعرض المعطى، نقياً بلا canvas — القياس محقون فيه، فاختباراته تسبق
 * أيّ رسم. الأقسام كما تشترطها المهمة: الترويسة بالبيانات القانونية، ورقم
 * الفاتورة وتاريخها، والأسطر بخياراتها، والخصم، والضريبة لكل معدل،
 * والمدفوعات والباقي، والتذييل — ونصّا الترويسة والتذييل من إعدادات
 * الفرع لا من القالب.
 *
 * المبالغ تُقرأ من أعدادٍ صحيحة بالسنتيم وتُنسّق بـ`formatMoney` — المُنسّق
 * نفسه الذي تعرضه الشاشات، فالورقة والشاشة لا تختلفان على المبلغ. وكلُّ
 * عنصرٍ يحمل محاذاته بمصطلحات canvas كما مُحلّ بمحض اللغة: جهةُ الابتداء
 * يمينٌ في العربية ويسارٌ في الفرنسية، فالأرقام دائماً بجهة النهاية.
 */

export type ReceiptLang = 'ar' | 'fr';

/** بيانات الفرع كما تحملها إعداداته النشطة (M1-5). */
export interface ReceiptBranch {
  name: string;
  legalName?: string;
  ice?: string;
  ifNumber?: string;
  rcNumber?: string;
  cnssNumber?: string;
  address?: string;
  phone?: string;
  /** نصا الترويسة والتذييل من الإعدادات، كما كتبهما المدير. */
  headerText?: string;
  footerText?: string;
}

export interface ReceiptLine {
  name: string;
  /** خيارات السطر، بأسمائها كما اختارها الكاشير. */
  options: string[];
  quantity: number;
  unitMinor: number;
  totalMinor: number;
}

export interface ReceiptTaxRate {
  /** مثل `20%`. */
  label: string;
  netMinor: number;
  taxMinor: number;
}

export interface ReceiptPayment {
  label: string;
  amountMinor: number;
}

export interface ReceiptData {
  lang: ReceiptLang;
  branch: ReceiptBranch;
  invoiceNumber: string;
  /** لحظة البيع، بصيغة ISO كما يحملها الصف. */
  createdAt: string;
  lines: ReceiptLine[];
  discountMinor?: number;
  taxByRate: ReceiptTaxRate[];
  payments: ReceiptPayment[];
  changeMinor?: number;
  netMinor: number;
  taxMinor: number;
  totalMinor: number;
}

/** عنصر رسمٍ على اللوحة: نصٌّ بموضعه ومحاذاته، أو خط فاصل. */
export type ReceiptDraw =
  | {
      kind: 'text';
      text: string;
      x: number;
      y: number;
      size: number;
      bold: boolean;
      align: 'left' | 'right' | 'center';
    }
  | { kind: 'rule'; y: number };

export interface PlannedReceipt {
  widthDots: number;
  heightDots: number;
  draws: ReceiptDraw[];
}

/** قياس النص محقونٌ فيه: الرسم الحقيقي يقيس بـcanvas، والاختبار يقدّر. */
export type TextMeasurer = (
  text: string,
  size: number,
  bold: boolean,
) => number;

export interface LayoutOptions {
  widthDots: number;
  measure: TextMeasurer;
}

/** تسميات القالب باللغتين — نصوصُ الفرع تُضاف فوقها لا تحلّ محلها. */
const LABELS = {
  ar: {
    invoice: 'فاتورة',
    qty: 'الكمية',
    net: 'الصافي',
    vat: 'ض.ق.م',
    paid: 'المدفوع',
    change: 'الباقي',
    grandTotal: 'المجموع',
    ice: 'ICE',
    tax: 'ض.ب',
    rc: 'س.ت',
    cnss: 'ض.ا.ج',
  },
  fr: {
    invoice: 'Facture',
    qty: 'Qté',
    net: 'HT',
    vat: 'TVA',
    paid: 'Payé',
    change: 'Reste',
    grandTotal: 'TOTAL',
    ice: 'ICE',
    tax: 'IF',
    rc: 'RC',
    cnss: 'CNSS',
  },
} as const;

const SIZE = { header: 30, small: 19, body: 23, total: 27 } as const;
const MARGIN = 16;
const LINE_GAP = 8;

/** يخطط الفاتورة كاملة: كلُّ نصٍّ بموضعه، وكلُّ سطرٍ طويلٍ ملفوف. */
export function planReceipt(
  data: ReceiptData,
  options: LayoutOptions,
): PlannedReceipt {
  const labels = LABELS[data.lang];
  const rtl = data.lang === 'ar';
  const { widthDots, measure } = options;
  const inner = widthDots - MARGIN * 2;
  const draws: ReceiptDraw[] = [];
  let y = MARGIN;

  /** جهة الابتداء: يمينٌ للعربية ويسارٌ للفرنسية. */
  const beginAnchor = (): { align: 'left' | 'right'; x: number } =>
    rtl
      ? { align: 'right', x: widthDots - MARGIN }
      : { align: 'left', x: MARGIN };
  /** جهة النهاية: حيث تسكن المبالغ دائماً. */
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
    // المتمركز يُلفّ كالاسم إن عرضُه تجاوز الورقة: لا سطرَ يُقص من طرفيه.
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
    // حارسُ التصادم: جهتان أعرض من الورقة تلتفّان سطرين — جهةَ الابتداء
    // ثم جهةَ النهاية، فلا كلمةً تُداس على ورقة 58 مم.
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
  const wrap = (value: string, size: number, bold: boolean): void => {
    // السطر الطويل يُلفّ كلمةً كلمة: لا حرف يضيع ولا كلمة تُقطع.
    const words = value.split(/\s+/).filter((word) => word.length > 0);
    let line = '';
    const flush = (): void => {
      if (line.length > 0) {
        textAt(line, beginAnchor(), size, bold);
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

  // ------------------------------------------------------------------
  // الترويسة: اسم الفرع والبيانات القانونية، ونص الترويسة من الإعدادات
  // ------------------------------------------------------------------
  centered(data.branch.name, SIZE.header, true);
  const legalLines: string[] = [];
  if (data.branch.legalName !== undefined)
    legalLines.push(data.branch.legalName);
  if (data.branch.address !== undefined) legalLines.push(data.branch.address);
  const ids: string[] = [];
  if (data.branch.ice !== undefined)
    ids.push(`${labels.ice}: ${data.branch.ice}`);
  if (data.branch.ifNumber !== undefined)
    ids.push(`${labels.tax}: ${data.branch.ifNumber}`);
  if (data.branch.rcNumber !== undefined)
    ids.push(`${labels.rc}: ${data.branch.rcNumber}`);
  if (data.branch.cnssNumber !== undefined)
    ids.push(`${labels.cnss}: ${data.branch.cnssNumber}`);
  if (ids.length > 0) legalLines.push(ids.join('  ·  '));
  if (data.branch.phone !== undefined) legalLines.push(data.branch.phone);
  for (const line of legalLines) {
    centered(line, SIZE.small);
  }
  if (data.branch.headerText !== undefined && data.branch.headerText !== '') {
    centered(data.branch.headerText, SIZE.body);
  }
  rule();

  // ------------------------------------------------------------------
  // رقم الفاتورة وتاريخها
  // ------------------------------------------------------------------
  twoSides(
    `${labels.invoice}: ${data.invoiceNumber}`,
    formatDate(data.createdAt),
    SIZE.body,
    true,
  );
  rule();

  // ------------------------------------------------------------------
  // الأسطر بخياراتها
  // ------------------------------------------------------------------
  for (const line of data.lines) {
    wrap(line.name, SIZE.body, true);
    for (const option of line.options) {
      centered(`+ ${option}`, SIZE.small);
    }
    twoSides(
      `${labels.qty}: ${line.quantity} × ${formatMoney(moneyOf(line.unitMinor), 'fr')}`,
      formatMoney(moneyOf(line.totalMinor), 'fr'),
      SIZE.body,
    );
  }
  rule();

  // ------------------------------------------------------------------
  // الخصم ثم الصافي والضريبة لكل معدل
  // ------------------------------------------------------------------
  if (data.discountMinor !== undefined && data.discountMinor > 0) {
    twoSides(
      data.lang === 'ar' ? 'خصم' : 'Remise',
      `-${formatMoney(moneyOf(data.discountMinor), 'fr')}`,
      SIZE.body,
    );
  }
  twoSides(labels.net, formatMoney(moneyOf(data.netMinor), 'fr'), SIZE.body);
  for (const rate of data.taxByRate) {
    // النسبة مع المبلغ في الخلية اللاتينية الخالصة: علامةُ % بعد الأرقام
    // تهاجر في القاعدة اليمينية (جُرّبت %20 و٪20) — فلا خلية مختلطة أصلاً.
    twoSides(
      labels.vat,
      `${rate.label} · ${formatMoney(moneyOf(rate.taxMinor), 'fr')}`,
      SIZE.small,
    );
  }
  rule();
  twoSides(
    labels.grandTotal,
    formatMoney(moneyOf(data.totalMinor), 'fr'),
    SIZE.total,
    true,
  );
  rule();

  // ------------------------------------------------------------------
  // المدفوعات والباقي
  // ------------------------------------------------------------------
  for (const payment of data.payments) {
    twoSides(
      `${labels.paid} (${payment.label})`,
      formatMoney(moneyOf(payment.amountMinor), 'fr'),
      SIZE.body,
    );
  }
  if (data.changeMinor !== undefined && data.changeMinor > 0) {
    twoSides(
      labels.change,
      formatMoney(moneyOf(data.changeMinor), 'fr'),
      SIZE.body,
      true,
    );
  }

  // ------------------------------------------------------------------
  // التذييل من الإعدادات
  // ------------------------------------------------------------------
  if (data.branch.footerText !== undefined && data.branch.footerText !== '') {
    rule();
    centered(data.branch.footerText, SIZE.body);
  }

  return { widthDots, heightDots: y + MARGIN, draws };
}

/** يحمي المخطط من أعدادٍ عشرية تسللت من أي مكان. */
function moneyOf(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error(
      `A receipt amount must be a safe non-negative integer of centimes, got ${amount}`,
    );
  }
  return minor(amount);
}

/** التاريخ كما تقرأه الورقة: سنة شهر يوم ثم الساعة، بأرقام غربية. */
function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`The receipt date is not an ISO instant: ${iso}`);
  }
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

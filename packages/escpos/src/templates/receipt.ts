import { concatCommands, cut, init, raster } from '../encoder.js';
import { type ReceiptData } from '../layout.js';
import { RECEIPT_WIDTH_80MM, renderReceiptBitmap } from '../raster.js';

/**
 * قالب الفاتورة (M2-11): من سجل الطلب إلى بايتات الطابعة، بخطوات §5.11
 * الثلاث — تخطيط، ثم نقطية أحادية، ثم ترميز ESC/POS: تهيئة، ثم الصورة،
 * ثم القطع. كلُّ ما يطبع من سجل الطلب وإعدادات الفرع، ولا نصَّ مبيعاً
 * في القالب.
 *
 * **القرار: الصورة أساسٌ لا CP1256.** البديل النصي (`receiptTextCp1256` أدناه)
 * يكتب العربية بترميز CP1256 حرفاً بحرف ويسلّم الطابعةَ مهمةَ وصل الحروف
 * وترتيبها — والطابعات الرخيصة لا تُشكّل العربية، فتخرج الورقة حروفًا
 * مفككة معكوسة الاتجاه، وخطُّها وأبعادُها تختلف بين طابعةٍ وأخرى فلا
 * تطابقَ في إعادة الطباعة. والصورة مرسومةٌ بخطٍّ ثابتٍ في الحزمة من سجل
 * الطلب نفسه، فإعادةُ الطباعة تطابق الأصل حرفاً — فالصورة أساس، والبديل
 * هنا موثق لمقارنة الحجم والبساطة على طابعةٍ تعرف العربية إتقاناً.
 */

export interface ReceiptRenderOptions {
  /** 576 لورقة 80 مم، و384 لورقة 58 مم. */
  widthDots?: number;
}

/** بايتات الطابعة الكاملة لفاتورة: تهيئة، صورة، قطع. */
export function receiptEscposBytes(
  data: ReceiptData,
  options: ReceiptRenderOptions = {},
): Uint8Array {
  const bitmap = renderReceiptBitmap(data, {
    widthDots: options.widthDots ?? RECEIPT_WIDTH_80MM,
  });
  return concatCommands(init(), raster(bitmap), cut());
}

// ---------------------------------------------------------------------------
// البديل النصي: CP1256 — موثق للمقارنة، لا طريقُ الطباعة المعتمد
// ---------------------------------------------------------------------------

/**
 * عربية CP1256 كما في الجدول القياسي: الحروف من 0xC0 إلى 0xF9، وما ليس
 * في الجدول يصير علامة استفهام — فلا نقطةَ عائمة ولا حرفَ مجهول يُكتب
 * بصمت.
 */
const CP1256: Readonly<Record<string, number>> = {
  ء: 0xc0,
  آ: 0xc1,
  أ: 0xc2,
  ؤ: 0xc3,
  إ: 0xc4,
  ئ: 0xc5,
  ا: 0xc6,
  ب: 0xc7,
  ة: 0xc8,
  ت: 0xc9,
  ث: 0xca,
  ج: 0xcb,
  ح: 0xcc,
  خ: 0xcd,
  د: 0xce,
  ذ: 0xcf,
  ر: 0xd0,
  ز: 0xd1,
  س: 0xd2,
  ش: 0xd3,
  ص: 0xd4,
  ض: 0xd5,
  ط: 0xd6,
  ظ: 0xd7,
  ع: 0xd8,
  غ: 0xd9,
  ـ: 0xda,
  ف: 0xdb,
  ق: 0xdc,
  ك: 0xdd,
  ل: 0xde,
  م: 0xdf,
  ن: 0xe0,
  ه: 0xe1,
  و: 0xe2,
  ى: 0xe3,
  ي: 0xe4,
  'ً': 0xe5,
  'ٌ': 0xe6,
  'ٍ': 0xe7,
  'َ': 0xe8,
  'ُ': 0xe9,
  'ِ': 0xea,
  '؛': 0xeb,
  '؟': 0xbf,
  '،': 0xa4,
};

/** يرمّز سطراً بCP1256: ASCII كما هو، والعربية بجدولها، والبقية استفهام. */
export function encodeCp1256(text: string): Uint8Array {
  const out: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0x3f;
    if (code < 0x80) {
      out.push(code);
      continue;
    }
    out.push(CP1256[char] ?? 0x3f);
  }
  return new Uint8Array(out);
}

/**
 * البديل النصي الموثق: الفاتورة سطوراً بCP1256 بأمر `ESC t` للجدول —
 * بايتاتٌ أقل بكثير، والطابعة ترسم بخطها، والعربية كما تعرفها الطابعة
 * لا كما نعرفها نحن. لُقارن به فاختارنا الصورة أساساً، والقرار في
 * docstring الوحدة.
 */
export function receiptTextCp1256(data: ReceiptData): Uint8Array {
  const lines: string[] = [];
  lines.push(data.branch.name);
  if (data.branch.ice !== undefined) lines.push(`ICE: ${data.branch.ice}`);
  lines.push(`Facture: ${data.invoiceNumber}`);
  for (const line of data.lines) {
    lines.push(
      `${line.name} x${line.quantity}  ${formatMinor(line.totalMinor)}`,
    );
  }
  lines.push(`TOTAL ${formatMinor(data.totalMinor)}`);
  if (data.branch.footerText !== undefined) {
    lines.push(data.branch.footerText);
  }
  return concatCommands(
    ...lines.map((line) => concatCommands(encodeCp1256(`${line}\n`))),
  );
}

function formatMinor(amount: number): string {
  return `${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, '0')} MAD`;
}

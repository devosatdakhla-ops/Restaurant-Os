/**
 * أوامر ESC/POS (M2-10)، كلُّ دالةٍ تعيد مصفوفة بايتاتٍ طازجة ولا تعتمد شيئاً:
 * هذه هي الحروف التي تكتبها الفاتورة على الطابعة، وملفُ `ESCPOS-REFERENCE.md`
 * في جذر الحزمة هو المرجع الذي تساويه البايتات بايتاً بايتاً.
 *
 * الفاتورة تُرسم صورةً بخطٍّ عربي (M2-11) فلا ترميزاً للنصوص هنا: ما تحتاجه
 * الطابعة صورةٌ نقطية أحادية تُرسل بأمر `GS v 0`، وأوامرُ ما حولها — تهيئة،
 * قطع، درج، تنبيه.
 */

const ESC = 0x1b;
const GS = 0x1d;

/** تهيئة `ESC @`: يعيد الطابعة إلى حدّاتها الافتراضية فيبدأ كلُّ عملٍ منها. */
export function init(): Uint8Array {
  return new Uint8Array([ESC, 0x40]);
}

/**
 * القطع `GS V`: الكاملة بـ`m=0`، والجزئية بـ`m=66` ونبضة تغذية صفر — فالورقة
 * تُقصّ حيثما شئت ولا تسقط إلا حين تُسلَّم.
 */
export function cut(mode: 'full' | 'partial' = 'full'): Uint8Array {
  return mode === 'full'
    ? new Uint8Array([GS, 0x56, 0x00])
    : new Uint8Array([GS, 0x56, 0x42, 0x00]);
}

/**
 * فتح الدرج `ESC p m t1 t2`: نبضةٌ على المخرج 2 (`m=0`)، وتشغيلُ 25×2 مللي
 * ثانية وتوقفُ 250×2 — البوق الذي يفتح درج النقدية، والقيم هي التي تعمل
 * على الطابعات الشائعة في السوق.
 */
export function drawerOpen(): Uint8Array {
  return new Uint8Array([ESC, 0x70, 0x00, 25, 250]);
}

/**
 * التنبيه الصوتي `ESC ( A` (أمر RT الصوتي): صفّارةُ الطابعة تنبض `times`
 * مرة، بتشغيلٍ وتوقفٍ بوحداتِ 100 مللي ثانية — نداءُ الطلب الجديد على شاشة
 * المطبخ لا يعتمد على سماعة الجهاز.
 */
export function beep(times = 2, onUnits = 5, offUnits = 5): Uint8Array {
  if (!Number.isInteger(times) || times < 1 || times > 5) {
    throw new Error('The buzzer repeats one to five times');
  }
  // pL pH يحملان طولَ ما بعدهما: fn ثم m ثم t1 ثم t2 — أربعة بايتات.
  return new Uint8Array([
    ESC,
    0x28,
    0x41,
    0x04,
    0x00,
    0x20,
    times,
    onUnits,
    offUnits,
  ]);
}

/** صورةٌ نقطية أحادية جاهزة لأمر `GS v 0`: صفوفٌ معبأة MSB أولاً. */
export interface MonochromeBitmap {
  widthDots: number;
  heightDots: number;
  /** طولُ الصف ceil(width/8)، وطولُ المصفوفة صفوفاً × بايتاتِ الصف. */
  rows: Uint8Array;
}

/**
 * الصورة النقطية `GS v 0 m xL xH yL yH [data]`: `m=0` للوضع العادي، و`x`
 * بايتاتُ السطر و`y` عددُ الأسطر، بالترتيب القليل البايت أولاً — فأبعادٌ
 * فوق 255 بايتاً تسافر صحيحة، والطابعة ترسم ما رسمه المخطط حرفاً.
 */
export function raster(bitmap: MonochromeBitmap): Uint8Array {
  const { widthDots, heightDots, rows } = bitmap;
  const bytesPerRow = Math.ceil(widthDots / 8);
  if (!Number.isInteger(widthDots) || widthDots < 1 || widthDots > 65_535 * 8) {
    throw new Error('The bitmap width is one to 65535 bytes times eight dots');
  }
  if (!Number.isInteger(heightDots) || heightDots < 1 || heightDots > 65_535) {
    throw new Error('The bitmap height is one to 65535 dots');
  }
  if (rows.length !== bytesPerRow * heightDots) {
    throw new Error('The bitmap rows do not fill its width and height');
  }

  const header = new Uint8Array([
    GS,
    0x76,
    0x30,
    0x00,
    xLow(bytesPerRow),
    xHigh(bytesPerRow),
    yLow(heightDots),
    yHigh(heightDots),
  ]);
  const out = new Uint8Array(header.length + rows.length);
  out.set(header, 0);
  out.set(rows, header.length);
  return out;
}

function xLow(bytesPerRow: number): number {
  return bytesPerRow & 0xff;
}

function xHigh(bytesPerRow: number): number {
  return (bytesPerRow >> 8) & 0xff;
}

function yLow(heightDots: number): number {
  return heightDots & 0xff;
}

function yHigh(heightDots: number): number {
  return (heightDots >> 8) & 0xff;
}

/** يجاور الأوامر بايتاً بايتاً في مصفوفة واحدة — جسمُ مهمة الطباعة. */
export function concatCommands(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

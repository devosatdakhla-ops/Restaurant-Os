import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';

import { type MonochromeBitmap } from './encoder.js';
import { ensureReceiptFont } from './fonts/font.js';
import {
  type PlannedReceipt,
  planReceipt,
  type ReceiptData,
} from './layout.js';

/**
 * من التخطيط إلى البايتات (§5.11، الخطوتان الأولى والثانية): اللوحة تُرسم
 * بيضاء بخطٍّ عربي محلي، وعناصرُ المخطط تُنفَّذ عليها، ثم تُعتبَر كلُّ نقطةٍ
 * بالعتبة الواحدة — ما هو أدكن من نصف درجةٍ يصير حبراً — فتخرج صورةٌ
 * نقطية أحادية جاهزة لأمر `GS v 0`، وصورةُ PNG ملونة للمراجعة بالعين.
 *
 * الرسم اللوني أولاً ثم العتبة لا نقاطٌ مبعثرة: الحروف متصلة بحوافّ ناعمة،
 * والعتبة تحتفظ بسمكها كما يراه العين.
 */

/** هل النص يحمل حرفاً عربياً؟ خليةٌ عربية قاعدتُها اليمين، لا غير. */
const HAS_ARABIC = /[\u0600-\u06FF]/;

export interface RenderOptions {
  /** 576 لورقة 80 مم، و384 لورقة 58 مم — نقاط طابعة 203 نقطة/بوصة. */
  widthDots: number;
}

/** عرضا الورقتين على طابعة 203 نقطة/بوصة (8 نقاط لكل مم). */
export const RECEIPT_WIDTH_80MM = 576;
export const RECEIPT_WIDTH_58MM = 384;

export interface RenderedReceipt {
  bitmap: MonochromeBitmap;
  /** المراجعة بالعين: ما سيطبع، بلونه وحروفه المتصلة. */
  png: Uint8Array;
}

/** يرسم الفاتورة ويخرج نقطيتَها الأحادية. */
export function renderReceiptBitmap(
  data: ReceiptData,
  options: RenderOptions,
): MonochromeBitmap {
  return drawReceipt(data, options).bitmap;
}

/** يرسم الفاتورة ويخرج نقطيتَها مع صورة PNG للمراجعة. */
export function renderReceiptWithPng(
  data: ReceiptData,
  options: RenderOptions,
): RenderedReceipt {
  return drawReceipt(data, options);
}

/** يرسم مخططاً جاهزاً ويحوّله نقطياً — لمن خطط بقياسٍ من عنده. */
export function drawPlanned(planned: PlannedReceipt): MonochromeBitmap {
  const canvas = drawPlannedOnCanvas(planned);
  return thresholdToBitmap(
    canvas.getContext('2d'),
    planned.widthDots,
    planned.heightDots,
  );
}

/** يرسم مخططاً جاهزاً ويخرج نقطيتَه مع صورة PNG للمراجعة بالعين (M3-5). */
export function drawPlannedWithPng(planned: PlannedReceipt): RenderedReceipt {
  const canvas = drawPlannedOnCanvas(planned);
  return {
    bitmap: thresholdToBitmap(
      canvas.getContext('2d'),
      planned.widthDots,
      planned.heightDots,
    ),
    png: new Uint8Array(canvas.toBuffer('image/png')),
  };
}

/** قياسٌ على اللوحة نفسِها التي يُرسم عليها: مخططاتُ القوالب الأخرى تستعيره. */
export function canvasMeasurer(
  text: string,
  size: number,
  bold: boolean,
): number {
  ensureReceiptFont();
  const canvas = createCanvas(8, 8);
  const ctx = canvas.getContext('2d');
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${ensureReceiptFont()}`;
  return ctx.measureText(text).width;
}

function drawReceipt(
  data: ReceiptData,
  options: RenderOptions,
): RenderedReceipt {
  const planned = planReceipt(data, {
    widthDots: options.widthDots,
    measure: canvasMeasurer,
  });
  const canvas = drawPlannedOnCanvas(planned);
  return {
    bitmap: thresholdToBitmap(
      canvas.getContext('2d'),
      planned.widthDots,
      planned.heightDots,
    ),
    png: new Uint8Array(canvas.toBuffer('image/png')),
  };
}

function drawPlannedOnCanvas(planned: PlannedReceipt) {
  ensureReceiptFont();
  const canvas = createCanvas(planned.widthDots, planned.heightDots);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, planned.widthDots, planned.heightDots);
  ctx.fillStyle = 'black';
  ctx.textBaseline = 'alphabetic';

  for (const draw of planned.draws) {
    if (draw.kind === 'rule') {
      ctx.fillRect(0, draw.y, planned.widthDots, 2);
      continue;
    }
    ctx.font = `${draw.bold ? 'bold ' : ''}${draw.size}px ${ensureReceiptFont()}`;
    ctx.textAlign = draw.align;
    // اتجاهُ القاعدة لكل خليةٍ بحسب محتواها: خليتُها عربيةً تُقرأ من اليمين
    // فتظل «ض.ق.م 20%» و«الكمية» بترتيبها، وخليلتُها اللاتينية تحفظ السالب
    // حيث وُضع — فلا نسبةَ تهاجر ولا كلمةٌ تُقلب.
    ctx.direction = HAS_ARABIC.test(draw.text) ? 'rtl' : 'ltr';
    ctx.fillText(draw.text, draw.x, draw.y);
  }
  return canvas;
}

/** عتبة الأحادية: أدكن من منتصف الدرجة حبرٌ، وما سواها ورقة. */
function thresholdToBitmap(
  ctx: SKRSContext2D,
  widthDots: number,
  heightDots: number,
): MonochromeBitmap {
  const { data } = ctx.getImageData(0, 0, widthDots, heightDots);
  const bytesPerRow = Math.ceil(widthDots / 8);
  const rows = new Uint8Array(bytesPerRow * heightDots);
  for (let y = 0; y < heightDots; y += 1) {
    for (let x = 0; x < widthDots; x += 1) {
      // القناة الحمراء تختصر: الرسم أسودٌ على أبيض، فالدرجة واحدة.
      const gray = data[(y * widthDots + x) * 4]!;
      if (gray < 128) {
        const rowStart = y * bytesPerRow;
        rows[rowStart + (x >> 3)]! |= 0x80 >> (x & 7);
      }
    }
  }
  return { widthDots, heightDots, rows };
}

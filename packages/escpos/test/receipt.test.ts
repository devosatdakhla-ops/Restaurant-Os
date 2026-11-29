import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { raster } from '../src/encoder.js';
import { type ReceiptData } from '../src/layout.js';
import {
  RECEIPT_WIDTH_58MM,
  RECEIPT_WIDTH_80MM,
  renderReceiptBitmap,
  renderReceiptWithPng,
} from '../src/raster.js';
import {
  encodeCp1256,
  receiptEscposBytes,
  receiptTextCp1256,
} from '../src/templates/receipt.js';

/**
 * الفاتورة المرسومة (M2-11): اللوحة تخرج نقطية أحادية بأبعاد الورقة، والحبر
 * موجود، والرسم متكررُ النتيجة — والصور المرجعية PNG تُعاد كتابتُها كلَّ
 * تشغيل في `test/snapshots/` لمراجعة العين: العربية متصلة ومرتبة، والقالب
 * بأقسامه كما خُطط.
 */

const SNAPSHOTS = join(import.meta.dirname, 'snapshots');

const DATA: ReceiptData = {
  lang: 'ar',
  branch: {
    name: 'مطعم التجربة',
    legalName: 'شركة التجربة للتموين',
    ice: '002345678000090',
    ifNumber: '40567890',
    rcNumber: '78945',
    cnssNumber: '9876543',
    address: 'شارع محمد الخامس 12، الدار البيضاء',
    phone: '0522000000',
    headerText: 'مرحباً بكم',
    footerText: 'شكراً لزيارتكم',
  },
  invoiceNumber: 'A1-20261127-00001',
  createdAt: '2026-11-27T14:30:00.000Z',
  lines: [
    {
      name: 'سندويش مشوي بالجبن',
      options: ['جبن إضافي', 'بدون سلطة'],
      quantity: 2,
      unitMinor: 4800,
      totalMinor: 9600,
    },
    {
      name: 'وجبة الشوي',
      options: ['مشروب غازي', 'بطاطس'],
      quantity: 1,
      unitMinor: 5900,
      totalMinor: 5900,
    },
    {
      name: 'شاي بالنعناع',
      options: [],
      quantity: 3,
      unitMinor: 1200,
      totalMinor: 3600,
    },
  ],
  discountMinor: 500,
  taxByRate: [{ label: '20%', netMinor: 13333, taxMinor: 2667 }],
  payments: [
    { label: 'نقداً', amountMinor: 10000 },
    { label: 'بطاقة', amountMinor: 8667 },
  ],
  changeMinor: 383,
  netMinor: 13333,
  taxMinor: 2667,
  totalMinor: 16000,
};

/** كم نقطة حبرٍ في الصورة: صفر يعني ورقةً بيضاء ولا فاتورة. */
function inkDots(bitmap: {
  widthDots: number;
  heightDots: number;
  rows: Uint8Array;
}): number {
  let ink = 0;
  for (const byte of bitmap.rows) {
    for (let bit = 0; bit < 8; bit += 1) {
      if ((byte & (0x80 >> bit)) !== 0) ink += 1;
    }
  }
  return ink;
}

function saveSnapshot(name: string, bytes: Uint8Array): void {
  mkdirSync(SNAPSHOTS, { recursive: true });
  writeFileSync(join(SNAPSHOTS, name), bytes);
}

describe('the rendered receipt', () => {
  it('renders the 80 mm receipt at its width, with ink and repeatable result', () => {
    const bitmap = renderReceiptBitmap(DATA, { widthDots: RECEIPT_WIDTH_80MM });
    expect(bitmap.widthDots).toBe(576);
    expect(bitmap.heightDots).toBeGreaterThan(100);
    expect(inkDots(bitmap)).toBeGreaterThan(1_000);

    const again = renderReceiptBitmap(DATA, { widthDots: RECEIPT_WIDTH_80MM });
    expect(Buffer.from(again.rows).equals(Buffer.from(bitmap.rows))).toBe(true);

    // الصورة المرجعية للعين: العربية متصلة والقالب بأقسامه.
    saveSnapshot(
      'receipt-80mm.png',
      renderReceiptWithPng(DATA, { widthDots: RECEIPT_WIDTH_80MM }).png,
    );
  });

  it('renders the 58 mm receipt narrower, with the same content wrapped', () => {
    const bitmap = renderReceiptBitmap(DATA, { widthDots: RECEIPT_WIDTH_58MM });
    expect(bitmap.widthDots).toBe(384);
    // العرض الأضيق لا يضيع محتوى: حبرٌ موجود وورقةٌ بطولها.
    expect(bitmap.heightDots).toBeGreaterThan(100);
    expect(inkDots(bitmap)).toBeGreaterThan(500);
    saveSnapshot(
      'receipt-58mm.png',
      renderReceiptWithPng(DATA, { widthDots: RECEIPT_WIDTH_58MM }).png,
    );
  });

  it('keeps the Arabic connected and in its order, unlike its reversed self', () => {
    // كلمةٌ عربية ونقيضها بالترتيب: إن كان الرسم يشكّل فعلاً فالصورتان
    // مختلفتان — والPNG المرجعية تحمل الحكم بالعين.
    const word = {
      ...DATA,
      lines: [
        {
          name: 'سندويش مشوي',
          options: [],
          quantity: 1,
          unitMinor: 4500,
          totalMinor: 4500,
        },
      ],
    };
    const reversed = {
      ...DATA,
      lines: [
        {
          name: 'ويشنوس يوشم',
          options: [],
          quantity: 1,
          unitMinor: 4500,
          totalMinor: 4500,
        },
      ],
    };
    const wordBitmap = renderReceiptBitmap(word, {
      widthDots: RECEIPT_WIDTH_80MM,
    });
    const reversedBitmap = renderReceiptBitmap(reversed, {
      widthDots: RECEIPT_WIDTH_80MM,
    });
    expect(inkDots(wordBitmap)).toBeGreaterThan(100);
    expect(
      Buffer.from(wordBitmap.rows).equals(Buffer.from(reversedBitmap.rows)),
    ).toBe(false);
    saveSnapshot(
      'shaping-check.png',
      renderReceiptWithPng(word, { widthDots: RECEIPT_WIDTH_80MM }).png,
    );
  });

  it('wraps the receipt in ESC/POS: init first, the raster inside, the cut last', () => {
    const bytes = receiptEscposBytes(DATA, { widthDots: RECEIPT_WIDTH_80MM });
    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);
    // أمر الصورة يلي التهيئة مباشرة، والقطع أخيرة: ثلاثُ خطواتٍ بلا زائد.
    const body = [...bytes];
    const rasterAt = body.findIndex(
      (byte, index) =>
        byte === 0x1d && body[index + 1] === 0x76 && body[index + 2] === 0x30,
    );
    expect(rasterAt).toBe(2);
    const tail = body.slice(-3);
    expect(tail).toEqual([0x1d, 0x56, 0x00]);

    const bitmap = renderReceiptBitmap(DATA, { widthDots: RECEIPT_WIDTH_80MM });
    // التهيئة والقطع تحيطان بأمر الصورة كاملاً (رأسُه وبياناتُه).
    expect(bytes.length).toBe(2 + raster(bitmap).length + 3);
  });

  it('writes the CP1256 alternative for the documented comparison', () => {
    // الحروف بجدولها القياسي، وASCII كما هو، والمجهول استفهام.
    expect([...encodeCp1256('باب')]).toEqual([0xc7, 0xc6, 0xc7]);
    expect([...encodeCp1256('A1-9')]).toEqual([0x41, 0x31, 0x2d, 0x39]);
    expect([...encodeCp1256('♠')]).toEqual([0x3f]);

    const bytes = receiptTextCp1256(DATA);
    expect(bytes.length).toBeLessThan(
      receiptEscposBytes(DATA, { widthDots: RECEIPT_WIDTH_80MM }).length,
    );
    saveSnapshot('receipt-cp1256.bytes', bytes);
  });
});

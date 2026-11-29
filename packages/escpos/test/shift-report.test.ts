import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { raster } from '../src/encoder.js';
import { RECEIPT_WIDTH_58MM, RECEIPT_WIDTH_80MM } from '../src/raster.js';
import {
  planShiftReport,
  shiftReportEscposBytes,
  type ShiftReportPrintData,
  shiftReportWithPng,
} from '../src/templates/shift-report.js';

/**
 * تقريرا الوردية المرسومان (M3-5): اللوحة تخرج نقطية أحادية بالعرض المعطى،
 * والحبرُ موجود، والرسمُ متكررُ النتيجة، والصورُ المرجعية تُكتب في
 * `test/snapshots/` لمراجعة العين — العربية متصلة، وأقسامُ التقرير
 * الثلاثة (المبيعات، والدرج، والجرد) كما خُطط، والجردُ في Z وحده.
 */

const SNAPSHOTS = join(import.meta.dirname, 'snapshots');

const Z_DATA: ShiftReportPrintData = {
  lang: 'ar',
  kind: 'z',
  branchName: 'مطعم التجربة — فرع المعاريف',
  deviceName: 'كاشير النافذة الأولى',
  openedAt: '2026-11-27T08:00:00.000Z',
  closedAt: '2026-11-27T16:30:00.000Z',
  grossMinor: 14700,
  discountMinor: 450,
  netMinor: 11875,
  taxMinor: 2375,
  totalMinor: 14250,
  refundedMinor: 1500,
  collectedByKind: { cash: 11550, card: 1200 },
  taxByRate: [{ taxRateBp: 2000, netMinor: 11875, taxMinor: 2375 }],
  orderCount: 3,
  openingFloatMinor: 20000,
  cashInMinor: 10000,
  cashOutMinor: 3000,
  expectedCashMinor: 31550,
  countedByKind: { cash: 31000, card: 1200 },
  varianceMinor: -550,
};

const X_DATA: ShiftReportPrintData = {
  ...Z_DATA,
  kind: 'x',
  closedAt: null,
  countedByKind: null,
  varianceMinor: null,
};

/** كم نقطة حبرٍ في الصورة: صفر يعني ورقةً بيضاء ولا تقرير. */
function inkDots(bitmap: { rows: Uint8Array }): number {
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

describe('the rendered shift reports', () => {
  it('plans the Z with its three sections and the count only in the Z', () => {
    // القياس التقديري يكفي للمخطط: كلُّ قسمٍ سطورُه ظاهرةٌ بالترتيب.
    const planned = planShiftReport(Z_DATA, {
      widthDots: RECEIPT_WIDTH_80MM,
      measure: estimate,
    });
    const texts = planned.draws
      .filter(
        (draw): draw is Extract<typeof draw, { kind: 'text' }> =>
          draw.kind === 'text',
      )
      .map((draw) => draw.text);
    expect(texts).toContain('تقرير Z');
    expect(texts).toContain('المبيعات');
    expect(texts).toContain('المتوقع');
    // Intl يضع فراغاً ضيقاً لا انكساراً بين الرقم والعملة، فالرقمُ والوحدة
    // تُفحصان منفصلين لا بنصٍّ واحدٍ يظنّ فراغه عادياً.
    expect(
      texts.some((text) => text.includes('315,50') && text.includes('MAD')),
    ).toBe(true);
    // الجردُ والفرق في Z وحده، والفرقُ سالبٌ بعلامته.
    expect(texts.some((text) => text.includes('المعدود'))).toBe(true);
    expect(
      texts.some((text) => text.includes('-5,50') && text.includes('MAD')),
    ).toBe(true);
  });

  it('plans the X without a count, whatever the fields may carry', () => {
    const planned = planShiftReport(X_DATA, {
      widthDots: RECEIPT_WIDTH_80MM,
      measure: estimate,
    });
    const texts = planned.draws
      .filter(
        (draw): draw is Extract<typeof draw, { kind: 'text' }> =>
          draw.kind === 'text',
      )
      .map((draw) => draw.text);
    expect(texts).toContain('تقرير X');
    expect(texts).toContain('المتوقع');
    expect(texts.join('\n')).not.toContain('المعدود');
    expect(texts.join('\n')).not.toContain('الفرق');
  });

  it('renders the 80 mm Z with ink, repeatably, and leaves the reference PNG', () => {
    const { bitmap, png } = shiftReportWithPng(Z_DATA, {
      widthDots: RECEIPT_WIDTH_80MM,
    });
    expect(bitmap.widthDots).toBe(576);
    expect(bitmap.heightDots).toBeGreaterThan(100);
    expect(inkDots(bitmap)).toBeGreaterThan(1_000);

    const again = shiftReportWithPng(Z_DATA, {
      widthDots: RECEIPT_WIDTH_80MM,
    }).bitmap;
    expect(Buffer.from(again.rows).equals(Buffer.from(bitmap.rows))).toBe(true);

    // الصورتان المرجعيتان للعين: العربية متصلة، وأقسامُ التقرير بأمامها.
    saveSnapshot('shift-report-z-80mm.png', png);
    saveSnapshot('shift-report-x-80mm.png', shiftReportWithPng(X_DATA).png);
  });

  it('renders the 58 mm Z narrower with its content wrapped', () => {
    const bitmap = shiftReportWithPng(Z_DATA, {
      widthDots: RECEIPT_WIDTH_58MM,
    }).bitmap;
    expect(bitmap.widthDots).toBe(384);
    expect(bitmap.heightDots).toBeGreaterThan(100);
    expect(inkDots(bitmap)).toBeGreaterThan(500);
  });

  it('renders the French Z on a left base, with its own labels', () => {
    const planned = planShiftReport(
      { ...Z_DATA, lang: 'fr' },
      {
        widthDots: RECEIPT_WIDTH_80MM,
        measure: estimate,
      },
    );
    const texts = planned.draws
      .filter(
        (draw): draw is Extract<typeof draw, { kind: 'text' }> =>
          draw.kind === 'text',
      )
      .map((draw) => draw.text);
    expect(texts).toContain('Rapport Z');
    expect(texts).toContain('Encaissé (Espèces)');
    expect(texts).toContain('Écart');
    expect(texts.join('\n')).not.toContain('المجموع');
  });

  it('wraps the report in ESC/POS: init first, the raster inside, the cut last', () => {
    const bytes = shiftReportEscposBytes(Z_DATA, {
      widthDots: RECEIPT_WIDTH_80MM,
    });
    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);
    const body = [...bytes];
    const rasterAt = body.findIndex(
      (byte, index) =>
        byte === 0x1d && body[index + 1] === 0x76 && body[index + 2] === 0x30,
    );
    expect(rasterAt).toBe(2);
    expect(body.slice(-3)).toEqual([0x1d, 0x56, 0x00]);
    expect(bytes.length).toBe(
      2 + raster(shiftReportWithPng(Z_DATA).bitmap).length + 3,
    );
  });
});

/** قياسٌ تقديريٌّ ثابتٌ للمخطط النقي: حرفٌ واحدٌ ستةُ نقاطٍ على عرضِ 80 مم. */
function estimate(text: string, size: number): number {
  return text.length * size * 0.55;
}

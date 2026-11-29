import { formatMoney } from '@ros/shared/format-money';
import { describe, expect, it } from 'vitest';

import {
  type PlannedReceipt,
  planReceipt,
  type ReceiptData,
} from '../src/layout.js';

/**
 * المخطط النقي (M2-11): القياس محقون، فالأقسام ومواضعها تُفحص بلا canvas.
 * عيّنة قياسٍ تقدّر كل حرفٍ بسبع نقاط: ثابتة تُقرأ بها الملفوفة والمحاذاة.
 */
const measurer = (text: string, size: number): number =>
  text.length * Math.ceil(size * 0.3);

const DATA: ReceiptData = {
  lang: 'ar',
  branch: {
    name: 'مطعم التجربة',
    legalName: 'شركة التجربة للتموين',
    ice: '002345678000090',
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
      options: ['جبن إضافي'],
      quantity: 2,
      unitMinor: 4800,
      totalMinor: 9600,
    },
  ],
  discountMinor: 500,
  taxByRate: [{ label: '20%', netMinor: 7583, taxMinor: 1517 }],
  payments: [
    { label: 'نقداً', amountMinor: 5000 },
    { label: 'بطاقة', amountMinor: 4617 },
  ],
  changeMinor: 383,
  netMinor: 7583,
  taxMinor: 1517,
  totalMinor: 9100,
};

/** نصوص المخطط بترتيبها، للفحص على الأقسام. */
function textsOf(planned: PlannedReceipt): string[] {
  return planned.draws
    .filter((draw) => draw.kind === 'text')
    .map((draw) => (draw.kind === 'text' ? draw.text : ''));
}

describe('the receipt layout planner', () => {
  it('plans every section in order: header, invoice, lines, totals, payments, footer', () => {
    const planned = planReceipt(DATA, { widthDots: 576, measure: measurer });
    const texts = textsOf(planned);

    const indexOf = (needle: string): number =>
      texts.findIndex((text) => text.includes(needle));
    expect(indexOf('مطعم التجربة')).toBe(0);
    expect(indexOf('ICE')).toBeGreaterThan(0);
    expect(indexOf('مرحباً بكم')).toBeGreaterThan(indexOf('0522000000'));
    expect(indexOf('A1-20261127-00001')).toBeGreaterThan(indexOf('مرحباً بكم'));
    expect(indexOf('سندويش مشوي بالجبن')).toBeGreaterThan(
      indexOf('A1-20261127-00001'),
    );
    expect(indexOf('+ جبن إضافي')).toBeGreaterThan(
      indexOf('سندويش مشوي بالجبن'),
    );
    expect(indexOf('خصم')).toBeGreaterThan(indexOf('الكمية'));
    expect(indexOf('20% ·')).toBeGreaterThan(indexOf('الصافي'));
    expect(indexOf('المجموع')).toBeGreaterThan(indexOf('ض.ق.م 20%'));
    expect(indexOf('المدفوع (نقداً)')).toBeGreaterThan(indexOf('المجموع'));
    expect(indexOf('الباقي')).toBeGreaterThan(indexOf('المدفوع (بطاقة)'));
    expect(indexOf('شكراً لزيارتكم')).toBe(texts.length - 1);
  });

  it('carries the amounts in French formatting on the reading-end side', () => {
    const planned = planReceipt(DATA, { widthDots: 576, measure: measurer });
    const total = planned.draws.find(
      (draw) => draw.kind === 'text' && draw.text.includes('المجموع'),
    );
    // المجموع بجهة الابتداء، ومبلغُه بجهة النهاية — الاثنان في الصف ذاته.
    expect(total).toMatchObject({ align: 'right', bold: true });
    const amount = planned.draws.find(
      (draw) => draw.kind === 'text' && draw.text === formatMoney(9100, 'fr'),
    );
    expect(amount).toMatchObject({ align: 'left', x: 16, bold: true });
  });

  it('wraps a long item name over as many lines as its words need', () => {
    const longName =
      'سندويش بالجبن والبيض والسلطة والبطاطس والخبز المحمص الطازج';
    const planned = planReceipt(
      {
        ...DATA,
        lines: [
          {
            name: longName,
            options: [],
            quantity: 1,
            unitMinor: 4500,
            totalMinor: 4500,
          },
        ],
      },
      { widthDots: 384, measure: measurer },
    );
    const texts = textsOf(planned);
    const from = texts.findIndex((text) => text.startsWith('سندويش'));
    const until = texts.findIndex((text) => text.includes('الكمية'));
    const nameLines = texts.slice(from, until);
    expect(nameLines.length).toBeGreaterThan(1);
    // اللفّة تُركّب الاسم كله بلا حرفٍ مفقود.
    expect(nameLines.join(' ')).toBe(longName);
  });

  it('drops the discount and the change rows when there are none', () => {
    const planned = planReceipt(
      {
        ...DATA,
        discountMinor: undefined,
        changeMinor: undefined,
        payments: [{ label: 'بطاقة', amountMinor: 9100 }],
      },
      { widthDots: 576, measure: measurer },
    );
    const texts = textsOf(planned);
    expect(texts.some((text) => text.includes('خصم'))).toBe(false);
    expect(texts.some((text) => text.includes('الباقي'))).toBe(false);
    expect(texts.some((text) => text.includes('المدفوع'))).toBe(true);
  });

  it('anchors the reading start to the left for the French receipt', () => {
    const planned = planReceipt(
      {
        ...DATA,
        lang: 'fr',
        branch: { ...DATA.branch, name: 'Restaurant Test' },
      },
      { widthDots: 576, measure: measurer },
    );
    const name = planned.draws.find(
      (draw) => draw.kind === 'text' && draw.text === 'Restaurant Test',
    );
    // الاسم الفرنسي بجهة اليسار، وسطرُ الفاتورة ببتداءٍ يساري.
    expect(name).toMatchObject({ align: 'center' });
    const invoice = planned.draws.find(
      (draw) => draw.kind === 'text' && draw.text.includes('Facture:'),
    );
    expect(invoice).toMatchObject({ align: 'left', x: 16 });
  });

  it('refuses a decimal amount before any paper is planned', () => {
    expect(() =>
      planReceipt(
        { ...DATA, totalMinor: 91.5 },
        { widthDots: 576, measure: measurer },
      ),
    ).toThrow(/safe non-negative integer/);
  });

  it('sizes the canvas to the planned height, whatever the content', () => {
    const short = planReceipt(
      {
        ...DATA,
        lines: [
          {
            name: 'شاي',
            options: [],
            quantity: 1,
            unitMinor: 1200,
            totalMinor: 1200,
          },
        ],
        footerText: undefined,
      },
      { widthDots: 576, measure: measurer },
    );
    const long = planReceipt(
      {
        ...DATA,
        lines: [
          {
            name: 'سندويش بالجبن والبيض والسلطة والبطاطس والخبز المحمص الطازج',
            options: [],
            quantity: 1,
            unitMinor: 4500,
            totalMinor: 4500,
          },
        ],
      },
      { widthDots: 384, measure: measurer },
    );
    expect(long.heightDots).toBeGreaterThan(short.heightDots);
  });
});

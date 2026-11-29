import type { CurrentUser } from '@ros/shared/schemas/auth';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  type RenderResult,
  screen,
  within,
} from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// اتصالُ اللحظي يُحاكى هنا: أحداثُه اختبارُ تكاملٍ على خادمٍ حقيقي.
vi.mock('../../app/use-realtime.js', () => ({
  REALTIME_EVENT_NAMES: [],
  useRealtime: () => ({ state: 'connected' as const }),
}));

import { initI18n } from '../../app/i18n.js';
import { Pos } from './pos.js';

/**
 * شاشةُ الكاشير (M2-13): المنيو يُرسم من جواب `/menu` الواحد، والبحثُ يُصفّي،
 * والنافدُ معلَّمٌ ومعطَّل، والنقرُ يُدخل السلة وترتفع المجموع، ونوعُ الطلب
 * يبدّل حقوله — والسلةُ تبقى بعد إعادةَ التحميل عبر المخزن المحفوظ.
 */

const cashier = {
  id: '018f6c9e-0000-7000-8000-000000000001',
  displayName: 'هدى',
  email: null,
  branchId: null,
  // جلسةُ صندوقٍ (M3-6): الكاشير يدخل برمزه فيحمل جهازَ صندوقه.
  deviceId: '018f6c9e-0000-7000-8000-0000000000d1',
  roles: ['cashier'],
};

/** جلسةُ مكتبٍ بلا جهازٍ: الورديةُ لا تربطها ولا شريطَ ورديةٍ لها. */
const officeUser: CurrentUser = { ...cashier, deviceId: null };

const MENU = {
  categories: [
    {
      id: '018f6c9e-0000-7000-8000-0000000000c1',
      name: { ar: 'الأساسية', fr: 'Principale' },
      sortOrder: 0,
      archivedAt: null,
      createdAt: '2026-11-28T00:00:00.000Z',
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
    {
      id: '018f6c9e-0000-7000-8000-0000000000c2',
      name: { ar: 'المشروبات', fr: 'Boissons' },
      sortOrder: 10,
      archivedAt: null,
      createdAt: '2026-11-28T00:00:00.000Z',
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
  ],
  items: [
    {
      id: '018f6c9e-0000-7000-8000-0000000000a1',
      name: { ar: 'سندويش مشوي', fr: 'Sandwich grillé' },
      categoryId: '018f6c9e-0000-7000-8000-0000000000c1',
      type: 'simple',
      price: 4500,
      taxRateId: '018f6c9e-0000-7000-8000-0000000000e1',
      taxRateBp: 2000,
      stationId: null,
      prepSeconds: 480,
      sortOrder: 0,
      isAvailable: true,
      modifierGroups: [
        {
          id: '018f6c9e-0000-7000-8000-0000000000d1',
          name: { ar: 'إضافات' },
          minSelections: 1,
          maxSelections: 2,
          options: [
            {
              id: '018f6c9e-0000-7000-8000-0000000000f1',
              name: { ar: 'جبن' },
              priceDelta: 300,
              stationId: null,
              isAvailable: true,
            },
            {
              id: '018f6c9e-0000-7000-8000-0000000000f2',
              name: { ar: 'حار' },
              priceDelta: 0,
              stationId: null,
              isAvailable: true,
            },
          ],
        },
      ],
      comboGroups: [],
    },
    {
      id: '018f6c9e-0000-7000-8000-0000000000a2',
      name: { ar: 'عصير برتقال' },
      categoryId: '018f6c9e-0000-7000-8000-0000000000c2',
      type: 'simple',
      price: 1200,
      taxRateId: '018f6c9e-0000-7000-8000-0000000000e1',
      taxRateBp: 2000,
      stationId: null,
      prepSeconds: 60,
      sortOrder: 0,
      isAvailable: false,
      modifierGroups: [],
      comboGroups: [],
    },
  ],
  deliveryFeeName: { ar: 'أجرة التوصيل', fr: 'Livraison' },
  deliveryTaxRateId: '018f6c9e-0000-7000-8000-0000000000e1',
  deliveryTaxRateBp: 2000,
  // قرارُ الفرع في جواب المنيو (M2-15): طرقُ الدفع وحدُّ الخصم.
  tenders: [
    {
      id: '018f6c9e-0000-7000-8000-000000000901',
      name: { ar: 'نقد' },
      kind: 'cash',
      requiresReference: false,
    },
  ],
  discountMaxBp: 1000,
  requireOpenShift: false,
  cashVarianceLimitMinor: 5000,
};

function stubMenu(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const raw =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const url = new URL(raw, 'http://localhost');
      if (url.pathname === '/api/v1/menu') {
        return Promise.resolve(
          new Response(JSON.stringify(window.__menu ?? MENU), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      // ورديةُ الصندوق كما يجيبها الخادم: ظرفٌ صريحٌ بshift أو بدونه (M3-6).
      if (url.pathname === '/api/v1/shifts/current') {
        return Promise.resolve(
          new Response(JSON.stringify({ shift: window.__shift ?? null }), {
            status: 200,
          }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    }),
  );
}

declare global {
  interface Window {
    __menu?: Record<string, unknown>;
    __shift?: Record<string, unknown> | null;
  }
}

/** ورديةٌ مفتوحةٌ على صندوق الكاشير كما يجيبها الخادم. */
const OPEN_SHIFT = {
  id: '018f6c9e-0000-7000-8000-0000000000b1',
  deviceId: cashier.deviceId,
  deviceName: 'كاشير الصالة',
  openedAt: '2026-11-28T08:00:00.000Z',
  openedByName: 'هدى الكاشير',
  openingFloatMinor: 20000,
  status: 'open',
  closedAt: null,
  closedByName: null,
  closeMode: null,
  closeReason: null,
};

function renderPos(user: CurrentUser = cashier): RenderResult {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <Pos user={user} />
    </QueryClientProvider>,
  );
}

describe('the cashier screen', () => {
  beforeAll(async () => {
    await initI18n();
  });

  beforeEach(() => {
    window.sessionStorage.clear();
    window.__menu = undefined;
    window.__shift = OPEN_SHIFT;
    stubMenu();
  });

  it('renders the menu grid grouped by category, with prices', async () => {
    renderPos();

    expect(
      await screen.findByRole('heading', { name: 'الأساسية' }),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'المشروبات' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'أضف سندويش مشوي إلى السلة' }),
    ).toBeTruthy();
    expect(screen.getByText('45,00 MAD')).toBeTruthy();
  });

  it('marks the sold-out item and refuses to add it', async () => {
    renderPos();

    const soldOut = await screen.findByRole('button', {
      name: 'أضف عصير برتقال إلى السلة',
    });
    expect(soldOut.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('نفد')).toBeTruthy();

    fireEvent.click(soldOut);
    expect(screen.getByText('السلة فارغة — اختر من المنيو')).toBeTruthy();
  });

  it('filters the items by search across both languages', async () => {
    renderPos();

    await screen.findByRole('button', { name: 'أضف سندويش مشوي إلى السلة' });
    fireEvent.change(screen.getByLabelText('البحث في المنيو'), {
      target: { value: 'عصير' },
    });
    expect(
      screen.queryByRole('button', { name: 'أضف سندويش مشوي إلى السلة' }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'أضف عصير برتقال إلى السلة' }),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText('البحث في المنيو'), {
      target: { value: 'grillé' },
    });
    expect(
      screen.getByRole('button', { name: 'أضف سندويش مشوي إلى السلة' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'أضف عصير برتقال إلى السلة' }),
    ).toBeNull();
  });

  it('fills the cart on click, merges repeated items, and clears when emptied', async () => {
    renderPos();

    // السندويش بأسئلة: النقرُ يفتح النافذة، والإلزاميُّ يمنع المتابعة.
    fireEvent.click(
      await screen.findByRole('button', { name: 'أضف سندويش مشوي إلى السلة' }),
    );
    expect(
      screen.getByRole('dialog', { name: 'نافذة سندويش مشوي' }),
    ).toBeTruthy();
    const addInDialog = screen.getByRole('button', { name: 'أضف' });
    expect(addInDialog.hasAttribute('disabled')).toBe(true);
    expect(
      screen.getByText('اختر من الأسئلة الإلزامية قبل المتابعة'),
    ).toBeTruthy();

    // اختيارُ جبنٍ يكمل الإلزامي فيُفتح الزر، والسعرُ يظهر عليه.
    // (النص مقسومٌ بعناصر داخلية فيُقبل بالجزء الثابت.)
    fireEvent.click(screen.getByRole('button', { name: /جبن/ }));
    expect(addInDialog.hasAttribute('disabled')).toBe(false);
    fireEvent.click(addInDialog);

    const totals = (): HTMLElement => screen.getByTestId('cart-totals');
    // 4500 + 300 = 4800 شاملة 20%: المجموع 48,00.
    expect(within(totals()).getByText('48,00 MAD')).toBeTruthy();
    expect(screen.queryByText('السلة فارغة — اختر من المنيو')).toBeNull();

    // النقرُ الثاني يفتح نافذةً جديدةً، والكمية تُرفع فيها إلى 2: السطران
    // متماثلا البنية فيندمجان — 3 × 48,00 = 144,00.
    // (النافذة تُعرف بغلافها فلا يختلط زرُّها بأزرار السلة تحته.)
    fireEvent.click(
      screen.getByRole('button', { name: 'أضف سندويش مشوي إلى السلة' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'نافذة سندويش مشوي' });
    fireEvent.click(within(dialog).getByRole('button', { name: /جبن/ }));
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'زد سندويش مشوي' }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'أضف' }));
    await within(totals()).findByText('144,00 MAD');

    // الأنقص ثلاثاً يفرّغ السطر المدموج فتعود السلة فارغة.
    fireEvent.click(screen.getByRole('button', { name: 'أنقص سندويش مشوي' }));
    await within(totals()).findByText('96,00 MAD');
    fireEvent.click(screen.getByRole('button', { name: 'أنقص سندويش مشوي' }));
    await within(totals()).findByText('48,00 MAD');
    fireEvent.click(screen.getByRole('button', { name: 'أنقص سندويش مشوي' }));
    expect(screen.getByText('السلة فارغة — اختر من المنيو')).toBeTruthy();
  });

  it('switches the order type and shows its fields', async () => {
    renderPos();

    await screen.findByRole('button', { name: 'أضف سندويش مشوي إلى السلة' });
    expect(screen.queryByLabelText('رقم الطاولة')).toBeNull();
    expect(screen.queryByLabelText('اسم العميل')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'في المكان' }));
    expect(screen.getByLabelText('رقم الطاولة')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'توصيل' }));
    expect(screen.getByLabelText('اسم العميل')).toBeTruthy();
    expect(screen.getByLabelText('هاتف العميل')).toBeTruthy();
    expect(screen.getByLabelText('عنوان التوصيل')).toBeTruthy();
    expect(screen.getByLabelText('أجرة التوصيل بالدرهم')).toBeTruthy();
    expect(screen.queryByLabelText('رقم الطاولة')).toBeNull();
  });

  it('adds the delivery fee into the totals from the fee field', async () => {
    renderPos();

    fireEvent.click(
      await screen.findByRole('button', { name: 'أضف سندويش مشوي إلى السلة' }),
    );
    fireEvent.click(screen.getByRole('button', { name: /حار/ }));
    fireEvent.click(screen.getByRole('button', { name: 'أضف' }));
    fireEvent.click(screen.getByRole('button', { name: 'توصيل' }));
    fireEvent.change(screen.getByLabelText('أجرة التوصيل بالدرهم'), {
      target: { value: '15' },
    });

    // 45,00 + 15,00 = 60,00، والمعاينة تحسب الأجرة كما يفعل الخادم.
    const totals = (): HTMLElement => screen.getByTestId('cart-totals');
    expect(within(totals()).getByText('60,00 MAD')).toBeTruthy();
  });

  it('restores the cart after a reload through the persisted store', async () => {
    // إعادةُ التحميل تُبقي sessionStorage: يُحاكى بإلغاء التثبيت ثم إعادة
    // الرسم على المخزن نفسه — فلا نقرةً ثانية ولا دخولاً للسلة من جديد.
    const root = renderPos();
    fireEvent.click(
      await screen.findByRole('button', { name: 'أضف سندويش مشوي إلى السلة' }),
    );
    fireEvent.click(screen.getByRole('button', { name: /حار/ }));
    fireEvent.click(screen.getByRole('button', { name: 'أضف' }));
    const totals = (): HTMLElement => screen.getByTestId('cart-totals');
    expect(within(totals()).getByText('45,00 MAD')).toBeTruthy();

    root.unmount();
    renderPos();
    // المنيو استعلامٌ غير متزامن في الرسم الثاني: يُنتظر كتلةُ المجاميع
    // نفسها أولاً — findBy داخل within لا يعيد محاولة الحاوية.
    const restoredTotals = await screen.findByTestId('cart-totals');
    expect(within(restoredTotals).getByText('45,00 MAD')).toBeTruthy();
    expect(
      within(screen.getByRole('complementary', { name: 'السلة' })).getByText(
        'سندويش مشوي',
      ),
    ).toBeTruthy();
  });

  it('shows the shift chip on a till session, and hides it for an office session', async () => {
    // جلسةُ الصندوق تحمل جهازها فشريطُها يقرأ ورديةَ الصندوق.
    const till = renderPos();
    expect(await screen.findByText('الوردية مفتوحة')).toBeTruthy();

    // جلسةُ المكتب بلا جهازٍ: لا ورديةَ لها ولا شريط.
    till.unmount();
    window.__shift = null;
    renderPos(officeUser);
    expect(
      await screen.findByRole('heading', { name: 'الأساسية' }),
    ).toBeTruthy();
    expect(screen.queryByTestId('shift-status')).toBeNull();
  });

  it('locks the checkout on a required-shift till with no shift, and frees it once one opens', async () => {
    // الفرعُ يشترط ورديةً (الافتراضي): بلا ورديةٍ لا زرَّ دفعٍ ولا طلبٍ يُرسل.
    window.__menu = { ...MENU, requireOpenShift: true } as unknown as Record<
      string,
      unknown
    >;
    window.__shift = null;
    const root = renderPos();

    fireEvent.click(
      await screen.findByRole('button', { name: 'أضف سندويش مشوي إلى السلة' }),
    );
    fireEvent.click(screen.getByRole('button', { name: /حار/ }));
    fireEvent.click(screen.getByRole('button', { name: 'أضف' }));

    expect(await screen.findByTestId('cart-totals')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'الدفع' })).toBeNull();
    expect(
      screen.getByText('افتح الوردية أولاً: الفرع يشترط ورديةً مفتوحةً للبيع'),
    ).toBeTruthy();

    // فُتحت الوردية على الصندوق نفسه (خادمٌ جديد كإعادةِ رسمٍ بعد الحدث):
    // السلةُ تبقى من مخزنها المحفوظ، والزرُّ يَظهر والرايةُ تزول.
    root.unmount();
    window.__shift = OPEN_SHIFT;
    renderPos();
    expect(await screen.findByTestId('shift-status')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'الدفع' })).toBeTruthy();
    expect(
      screen.queryByText('افتح الوردية أولاً: الفرع يشترط ورديةً مفتوحةً للبيع'),
    ).toBeNull();
  });
});

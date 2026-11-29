import { expect, type Page, test } from '@playwright/test';

import {
  CASHIER_PIN,
  seedShiftFixture,
  signInByPinApi,
  SIMPLE_ITEM_NAME,
} from './helpers-shift.js';

/**
 * التقاريرُ وسجلُّ الحركات من اللوحة من طرفٍ إلى طرف (M3-7 وM3-8): بيعٌ
 * نقديٌّ على الفرع بجلسةِ المكتب — بلا ورديةٍ ولا جهازٍ كما يقرر الخادم —
 * وورديةُ صندوقٍ تُفتح وتُغلق برمزِ الكاشير، ثم المالكُ يقرأ من اللوحة
 * لوحةَ اليومِ بالدرهمِ المغربي وجدولَ الأصناف، ودفترَ الحركاتِ بسطرَيْ
 * الوردية — دفتراً يُقرأ ولا يُعدّل: لا زرَّ في صفحته.
 */

test.beforeAll(async ({ request }) => {
  await seedShiftFixture(request);
});

async function signInOwner(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('button', { name: 'دخول الإدارة' }).click();
  await page.getByLabel('البريد الإلكتروني').fill('owner@demo.local');
  await page.getByLabel('كلمة المرور').fill('owner-password-1');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/catalog$/);
}

test('the office reads the day and the ledger from the dashboard', async ({
  page,
  request,
}) => {
  const ownerIn = await request.post('/api/v1/auth/password', {
    data: { email: 'owner@demo.local', password: 'owner-password-1' },
  });
  expect(ownerIn.ok()).toBeTruthy();
  const ownerCookie =
    (ownerIn.headers()['set-cookie'] ?? '').split(';')[0] ?? '';

  // بيعٌ نقديٌّ بجلسةِ المكتب: جهازٌ لا يحملها فتبيع بلا طابعٍ كما قرر الخادم.
  const items = (await (
    await request.get('/api/v1/items', { headers: { cookie: ownerCookie } })
  ).json()) as Array<{ id: string; name: { ar: string } }>;
  const coffee = items.find((item) => item.name.ar === SIMPLE_ITEM_NAME);
  expect(coffee).toBeTruthy();
  const tenders = (await (
    await request.get('/api/v1/tender-types', {
      headers: { cookie: ownerCookie },
    })
  ).json()) as Array<{ id: string; kind: string }>;
  const cash = tenders.find((tender) => tender.kind === 'cash');
  expect(cash).toBeTruthy();
  const sale = await request.post('/api/v1/orders', {
    headers: { cookie: ownerCookie },
    data: {
      mode: 'place',
      cart: {
        lines: [
          {
            itemId: coffee!.id,
            quantity: 1,
            modifierOptionIds: [],
            comboChoices: [],
          },
        ],
        orderType: 'takeaway',
      },
      payments: [{ tenderTypeId: cash!.id, amountMinor: 1500 }],
    },
  });
  expect(sale.ok(), `POST orders → ${await sale.text()}`).toBeTruthy();

  // ورديةُ صندوقٍ تُفتح وتُغلق بجردٍ مطابق برمزِ الكاشير: سطرا الدفتر.
  const cashierCookie = await signInByPinApi(request, CASHIER_PIN);
  const shift = await request.post('/api/v1/shifts', {
    headers: { cookie: cashierCookie },
    data: { openingFloatMinor: 20000 },
  });
  expect(shift.ok(), `POST shifts → ${await shift.text()}`).toBeTruthy();
  const shiftId = ((await shift.json()) as { id: string }).id;
  const closed = await request.post(`/api/v1/shifts/${shiftId}/close`, {
    headers: { cookie: cashierCookie },
    data: { countedByKind: { cash: 20000 } },
  });
  expect(closed.ok(), `POST close → ${await closed.text()}`).toBeTruthy();

  // المالكُ يفتح التقارير: لوحةُ اليومِ تحمل البيعَ بالدرهم المغربي،
  // والصنفُ في جدوله، وأزرارُ CSVِ التقاريرِ الأربعة.
  await signInOwner(page);
  await page.goto('/admin/reports');
  await expect(page.getByRole('heading', { name: 'التقارير' })).toBeVisible();
  await expect(page.getByText(/15,00/).first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    page.getByRole('cell', { name: SIMPLE_ITEM_NAME }),
  ).toBeVisible();
  for (const kind of ['sales', 'vat', 'tenders', 'adjustments']) {
    await expect(page.getByTestId(`csv-${kind}`)).toBeVisible();
  }

  // سجلُّ الحركات: سطرا الورديةِ يظهران بتفصيلِهما، والصفحةُ بلا زرٍّ
  // تعديلٍ ولا حذفٍ — دفترٌ يُقرأ لا يُمَس.
  await page.goto('/admin/audit');
  await expect(
    page.getByRole('heading', { name: 'سجل الحركات' }),
  ).toBeVisible();
  await expect(page.getByText('الفرق قبل وبعد').first()).toBeVisible({
    timeout: 15_000,
  });
  // سطرا الورديةِ على «shift»، والموافقُ لا يظهر — الغلقُ بلا فرقٍ فوق
  // الحدِ لا يطلب موافقةَ أحد.
  await expect(page.getByText('على shift').first()).toBeVisible({
    timeout: 15_000,
  });
  expect(await page.getByText('هدى الكاشير').count()).toBeGreaterThanOrEqual(2);
  // قسمُ الدفترِ نفسُه بلا زرٍّ — الأزرارُ الظاهرةُ للشريطِ واللغةِ والخروج.
  const ledger = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'سجل الحركات' }),
  });
  await expect(ledger.getByRole('button')).toHaveCount(0);
});

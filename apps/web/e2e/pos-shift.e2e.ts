import { expect, test } from '@playwright/test';

import {
  CASHIER_PIN,
  jobStatusOf,
  MANAGER_PIN,
  seedShiftFixture,
  signInByPin,
  signInByPinApi,
  SIMPLE_ITEM_NAME,
} from './helpers-shift.js';

/**
 * نافذةُ الوردية على الكاشير من طرفٍ إلى طرف (M3-6): بلا ورديةٍ لا بيع —
 * الشريطُ يقرأ ورديةَ الصندوق، والنافذةُ تفتحها بمبلغها الافتتاحي وتعرض
 * ملخصَ X الحي، وطباعةُ X مهمةٌ في الطابور، والإغلاقُ بجردٍ يُظهر الفرقَ
 * قبل التأكيد، وحركةُ النقدِ وفتحُ الدرجِ بسببٍ وموافقةٍ على جلسةِ من
 * يملك المفتاحَ (مدير الفرع على الصندوق نفسه)، ودفترُ الحركات يتذكرها.
 *
 * الخوادم حقيقية: حزمةُ الإنتاج على PGlite مزروعٍ ببذرة العرض، والواجهة
 * المبنية. كلُّ اختبارٍ متصفحُه بجهازٍ جديدٍ فيفتح ورديةَ صندوقه هو.
 */

test.beforeAll(async ({ request }) => {
  await seedShiftFixture(request);
});

test('the till sells only over an open shift, and its X and Z ride the queue', async ({
  page,
  request,
}) => {
  const apiCookie = await signInByPinApi(request, CASHIER_PIN);
  await signInByPin(page, CASHIER_PIN);
  await expect(page).toHaveURL(/\/pos$/);
  const chip = page.getByTestId('shift-status');

  // بلا ورديةٍ لا دفع: الفرعُ مشترطٌ بها (الافتراضي).
  await expect(chip).toContainText('لا وردية');
  await page
    .getByRole('button', { name: `أضف ${SIMPLE_ITEM_NAME} إلى السلة` })
    .click();
  await expect(page.getByTestId('cart-totals')).toContainText('15,00');
  await expect(
    page.getByText('افتح الوردية أولاً: الفرع يشترط ورديةً مفتوحةً للبيع'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'الدفع', exact: true }),
  ).toHaveCount(0);

  // نافذةُ الوردية تفتحها بمبلغها الافتتاحي وتعرض ملخصَ X الحي.
  await chip.click();
  const dialog = page.getByRole('dialog', { name: 'الوردية' });
  await dialog.getByLabel('المبلغ الافتتاحي بالدرهم').fill('200');
  await dialog.getByRole('button', { name: 'افتح الوردية' }).click();
  await expect(dialog.getByTestId('shift-main-panel')).toBeVisible();
  const salesRow = dialog.getByTestId('shift-x-report').locator('dd').first();
  await expect(salesRow).toHaveText('0,00 MAD');
  await dialog.getByRole('button', { name: 'إلغاء' }).click();
  await expect(chip).toContainText('الوردية مفتوحة');

  // البيعُ الآن يمرّ نقداً وينتهي في الطابور.
  await page.getByRole('button', { name: 'الدفع', exact: true }).click();
  const checkout = page.getByRole('dialog', { name: 'الدفع' });
  await checkout.getByRole('button', { name: 'نقداً' }).click();
  await checkout.getByLabel('المبلغ بالدرهم').fill('15');
  await checkout.getByRole('button', { name: 'أدفع وأرسل' }).click();
  await expect(page.getByRole('dialog', { name: 'تم البيع' })).toBeVisible();
  await page.getByRole('button', { name: 'بيع جديد' }).click();
  await expect
    .poll(async () => jobStatusOf(request, 'receipt', apiCookie), {
      timeout: 15_000,
    })
    .toBe('done');

  // طباعةُ X: مهمةُ تقريرٍ تحمل أرقامَ لحظةِ الطلب — 15,00 مبيعاً.
  await chip.click();
  await dialog.getByRole('button', { name: 'اطبع تقرير X' }).click();
  await expect
    .poll(async () => jobStatusOf(request, 'report', apiCookie), {
      timeout: 15_000,
    })
    .toBe('done');
  await expect(salesRow).toHaveText('15,00 MAD');
  await dialog.getByRole('button', { name: 'إلغاء' }).click();

  // الإغلاقُ بالجرد المطابق: الفرقُ صفرٌ ظاهرٌ قبل التأكيد، وبلا موافقة.
  await chip.click();
  await dialog.getByTestId('shift-close-button').click();
  // المتوقع 215 = الافتتاحي 200 + البيع 15.
  await expect(dialog.getByLabel('ما عُدّ نقداً')).toBeVisible();
  await dialog.getByLabel('ما عُدّ نقداً').fill('215');
  await dialog.getByLabel('ما عُدّ بطاقة').fill('0');
  await dialog.getByLabel('ما عُدّ غير ذلك').fill('0');
  await expect(dialog.getByTestId('shift-variance')).toContainText('0,00 MAD');
  await dialog.getByRole('button', { name: 'أغلق واحفظ تقرير Z' }).click();
  await expect(dialog.getByTestId('shift-done')).toContainText(
    'أُغلقت الوردية. الفرق: 0,00 MAD',
  );
  await expect
    .poll(async () => jobStatusOf(request, 'report', apiCookie), {
      timeout: 15_000,
    })
    .toBe('done');

  // بعد الغلق يعود الشريطُ إلى «لا وردية» ولا ورديةً ثانيةَ على الجهاز.
  await dialog.getByRole('button', { name: 'رجوع' }).click();
  await dialog.getByRole('button', { name: 'إلغاء' }).click();
  await expect(chip).toContainText('لا وردية');
});

test('the manager moves the cash and opens the drawer on the same till, and the ledger remembers', async ({
  page,
  request,
}) => {
  // مديرُ الفرع يهبط لوحةَ التحكم، فالورديةُ على الكاشير: ينقُل نفسَه إليها
  // بجهازِه (جلسةُ الرمز تحمل جهاز الصندوق نفسَه).
  const apiCookie = await signInByPinApi(request, MANAGER_PIN);
  await signInByPin(page, MANAGER_PIN);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto('/pos');
  const chip = page.getByTestId('shift-status');

  // مديرُ الفرع يفتح ورديةَ هذا الصندوق أولاً: الحركاتُ على المفتوحةِ وحدها.
  await chip.click();
  const dialog = page.getByRole('dialog', { name: 'الوردية' });
  await dialog.getByLabel('المبلغ الافتتاحي بالدرهم').fill('200');
  await dialog.getByRole('button', { name: 'افتح الوردية' }).click();
  await expect(dialog.getByTestId('shift-main-panel')).toBeVisible();

  // حركةُ إدخالٍ نقدٍ بسببٍ وموافقة صاحبِ المفتاح.
  await dialog.getByRole('button', { name: 'حركة نقد' }).click();
  await dialog.getByRole('button', { name: 'إدخال نقد' }).click();
  await dialog.getByLabel('المبلغ بالدرهم').fill('10');
  await dialog.getByLabel('السبب').fill('شحن من الخزنة');
  await dialog.getByLabel('رمز الموافقة').fill(MANAGER_PIN);
  await dialog.getByRole('button', { name: 'سجّل الحركة' }).click();
  await expect(dialog.getByTestId('shift-done')).toContainText(
    'سُجّلت حركة بمبلغ 10,00 MAD',
  );

  // فتحُ الدرج دون بيعٍ بموافقته — والسببُ يبقى فارغاً بلا عائق.
  await dialog.getByRole('button', { name: 'رجوع' }).click();
  await dialog.getByRole('button', { name: 'افتح الدرج' }).click();
  await dialog.getByLabel('رمز الموافقة').fill(MANAGER_PIN);
  await dialog.getByRole('button', { name: 'افتح الدرج' }).click();
  await expect(dialog.getByTestId('shift-done')).toContainText(
    'فُتح الدرج وسُجّل',
  );
  await dialog.getByRole('button', { name: 'إلغاء' }).click();

  // دفترُ الحركات يتذكر الفعلين (M3-4): صفٌّ لكلٍّ منهما بالمُوافِق والسبب.
  const moved = (await (
    await request.get('/api/v1/audit-logs?action=cash.moved', {
      headers: { cookie: apiCookie },
    })
  ).json()) as Array<Record<string, unknown>>;
  const movedRow = moved.find(
    (row) => (row.reason as string | null) === 'شحن من الخزنة',
  );
  expect(movedRow).toBeTruthy();
  const opened = (await (
    await request.get('/api/v1/audit-logs?action=drawer.opened', {
      headers: { cookie: apiCookie },
    })
  ).json()) as Array<Record<string, unknown>>;
  expect(opened.length).toBeGreaterThanOrEqual(1);

  // الغلقُ بالجرد المطابق 210 = الافتتاحي 200 + المُدخل 10، والدرجُ سؤالٌ
  // بلا مبلغ. وتقريرُ Z يُطبع مع الإغلاق لا قبله ولا بعده.
  await chip.click();
  await dialog.getByTestId('shift-close-button').click();
  await dialog.getByLabel('ما عُدّ نقداً').fill('210');
  await dialog.getByLabel('ما عُدّ بطاقة').fill('0');
  await dialog.getByLabel('ما عُدّ غير ذلك').fill('0');
  await expect(dialog.getByTestId('shift-variance')).toContainText('0,00 MAD');
  await dialog.getByRole('button', { name: 'أغلق واحفظ تقرير Z' }).click();
  await expect(dialog.getByTestId('shift-done')).toContainText(
    'أُغلقت الوردية. الفرق: 0,00 MAD',
  );
  await expect
    .poll(async () => jobStatusOf(request, 'drawer', apiCookie), {
      timeout: 15_000,
    })
    .toBe('done');
});

import { expect, test } from '@playwright/test';

import {
  jobStatusOf,
  MANAGER_PIN,
  seedShiftFixture,
  signInByPin,
  signInByPinApi,
  SIMPLE_ITEM_NAME,
} from './helpers-shift.js';

/**
 * نهايةُ إلى طرفٍ للورديات (M3-9): فتحٌ بمبلغه، ثم بيعٌ يُطبع، ثم حركةُ
 * نقدٍ بموافقتها، ثم إغلاقٌ بجردٍ يطابق تقريرَ Z — وكلُّ عمليةٍ كتبت
 * سطرَ حركةٍ في الدفتر. ثم سيناريو الفرق: حصرٌ يتجاوز حدَّ الفرع يُظهر
 * الفرقَ قبل التأكيد ويطلب رمزَ الموافقةَ صاحبِ `shifts.force_close`
 * قبل أن يُغلق.
 *
 * كلُّ اختبارٍ متصفحُه بجهازٍ جديدٍ فيفتح ورديةَ صندوقه هو، والخادمُ واحدٌ
 * مزروعٌ ببذرة العرض.
 */

test.beforeAll(async ({ request }) => {
  await seedShiftFixture(request);
});

test('the shift narrative: open, sell, move cash, close — and Z matches the tale', async ({
  page,
  request,
}) => {
  // مديرُ الفرع يهبط لوحةَ التحكم، فالورديةُ على الكاشير: ينقُل نفسَه إليها.
  const apiCookie = await signInByPinApi(request, MANAGER_PIN);
  await signInByPin(page, MANAGER_PIN);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto('/pos');
  const chip = page.getByTestId('shift-status');
  const dialog = page.getByRole('dialog', { name: 'الوردية' });

  // 1) الافتتاح بمبلغه الافتتاحي.
  await chip.click();
  await dialog.getByLabel('المبلغ الافتتاحي بالدرهم').fill('200');
  await dialog.getByRole('button', { name: 'افتح الوردية' }).click();
  await expect(dialog.getByTestId('shift-main-panel')).toBeVisible();
  await dialog.getByRole('button', { name: 'إلغاء' }).click();

  // 2) بيعٌ نقدٍ يُطبع فاتورتُه.
  await page
    .getByRole('button', { name: `أضف ${SIMPLE_ITEM_NAME} إلى السلة` })
    .click();
  await expect(page.getByTestId('cart-totals')).toContainText('15,00');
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

  // 3) حركةُ إدخالٍ نقدٍ بسببٍ وموافقة.
  await chip.click();
  await dialog.getByRole('button', { name: 'حركة نقد' }).click();
  await dialog.getByRole('button', { name: 'إدخال نقد' }).click();
  await dialog.getByLabel('المبلغ بالدرهم').fill('10');
  await dialog.getByLabel('السبب').fill('شحن من الخزنة');
  await dialog.getByLabel('رمز الموافقة').fill(MANAGER_PIN);
  await dialog.getByRole('button', { name: 'سجّل الحركة' }).click();
  await expect(dialog.getByTestId('shift-done')).toContainText(
    'سُجّلت حركة بمبلغ 10,00 MAD',
  );

  // 4) الإغلاقُ بالجرد المطابق: 225 = الافتتاحي 200 + البيع 15 + المُدخل 10
  //    — والفرقُ صفرٌ يطابق ما يحمله تقريرُ Z.
  await dialog.getByRole('button', { name: 'رجوع' }).click();
  await dialog.getByTestId('shift-close-button').click();
  await expect(dialog.getByText('النقد المتوقع: 225,00 MAD')).toBeVisible();
  await dialog.getByLabel('ما عُدّ نقداً').fill('225');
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

  // 5) الدفترُ يروي القصةَ كلَّها: سطرُ الافتتاح، وسطرُ الحركة، وسطرُ الغلق.
  const opened = (await (
    await request.get('/api/v1/audit-logs?action=shifts.opened', {
      headers: { cookie: apiCookie },
    })
  ).json()) as Array<Record<string, unknown>>;
  expect(opened.length).toBeGreaterThanOrEqual(1);
  const moved = (await (
    await request.get('/api/v1/audit-logs?action=cash.moved', {
      headers: { cookie: apiCookie },
    })
  ).json()) as Array<Record<string, unknown>>;
  expect(
    moved.some((row) => (row.reason as string | null) === 'شحن من الخزنة'),
  ).toBeTruthy();
  const closed = (await (
    await request.get('/api/v1/audit-logs?action=shifts.closed', {
      headers: { cookie: apiCookie },
    })
  ).json()) as Array<Record<string, unknown>>;
  expect(closed.length).toBeGreaterThanOrEqual(1);
});

test('a close beyond the variance limit shows the gap first and asks the approval PIN', async ({
  page,
  request,
}) => {
  // مديرُ الفرع يهبط لوحةَ التحكم، فالورديةُ على الكاشير: ينقُل نفسَه إليها.
  const apiCookie = await signInByPinApi(request, MANAGER_PIN);
  await signInByPin(page, MANAGER_PIN);
  await expect(page).toHaveURL(/\/admin/);
  await page.goto('/pos');
  const chip = page.getByTestId('shift-status');
  const dialog = page.getByRole('dialog', { name: 'الوردية' });

  // ورديةٌ بلا بيعٍ: المتوقعُ هو الافتتاحي وحده.
  await chip.click();
  await dialog.getByLabel('المبلغ الافتتاحي بالدرهم').fill('200');
  await dialog.getByRole('button', { name: 'افتح الوردية' }).click();
  await expect(dialog.getByTestId('shift-main-panel')).toBeVisible();
  await dialog.getByRole('button', { name: 'إلغاء' }).click();

  // الجردُ ناقصٌ 55,00 — فوق حدِّ الفرع (50,00): الفرقُ ظاهرٌ قبل التأكيد
  // والزرُّ معطّلٌ حتى يجيء رمزُ موافقةٍ صاحبُ المفتاح.
  await chip.click();
  await dialog.getByTestId('shift-close-button').click();
  await dialog.getByLabel('ما عُدّ نقداً').fill('145');
  await dialog.getByLabel('ما عُدّ بطاقة').fill('0');
  await dialog.getByLabel('ما عُدّ غير ذلك').fill('0');
  await expect(dialog.getByTestId('shift-variance')).toContainText(
    '-55,00 MAD',
  );
  await expect(dialog.getByTestId('shift-variance')).toContainText('فوق الحد');
  const confirm = dialog.getByRole('button', { name: 'أغلق واحفظ تقرير Z' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('رمز الموافقة').fill(MANAGER_PIN);
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(dialog.getByTestId('shift-done')).toContainText(
    'أُغلقت الوردية. الفرق: -55,00 MAD',
  );

  // الدفترُ يحمل سطرَ الغلق، والشريطُ يعود إلى «لا وردية».
  const closed = (await (
    await request.get('/api/v1/audit-logs?action=shifts.closed', {
      headers: { cookie: apiCookie },
    })
  ).json()) as Array<Record<string, unknown>>;
  expect(closed.length).toBeGreaterThanOrEqual(1);
  await dialog.getByRole('button', { name: 'رجوع' }).click();
  await dialog.getByRole('button', { name: 'إلغاء' }).click();
  await expect(chip).toContainText('لا وردية');
});

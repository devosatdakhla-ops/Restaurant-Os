import { expect, test } from '@playwright/test';

/**
 * The settings flow of M1-10 over the real servers: the owner fills the
 * branch's legal identity and saves it, adds a tax rate, a way to pay, a
 * printer, a kitchen station and a screen bound to it — and sees the screen's
 * link. The second test reopens the page and finds the write still there: the
 * settings read back the way they were written. Tests run in order (one
 * worker); the second reuses what the first wrote.
 */

const LEGAL_NAME = 'مطعم الذواقة للمأكولات';
const ICE = '0522446688000';

async function signInOwner(
  page: import('@playwright/test').Page,
): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('button', { name: 'دخول الإدارة' }).click();
  await page.getByLabel('البريد الإلكتروني').fill('owner@demo.local');
  await page.getByLabel('كلمة المرور').fill('owner-password-1');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/catalog$/);
  await page.getByRole('link', { name: 'الإعدادات' }).click();
  await expect(page).toHaveURL(/\/admin\/settings$/);
}

test('the manager writes the settings the branch will run on', async ({
  page,
}) => {
  await signInOwner(page);

  // The branch and its invoice.
  await expect(
    page.getByRole('heading', { name: 'بيانات الفرع والفاتورة' }),
  ).toBeVisible();
  await page.getByLabel('الاسم القانوني').fill(LEGAL_NAME);
  await page.getByLabel('ICE').fill(ICE);
  await page.getByRole('button', { name: 'حفظ' }).click();
  await expect(page.getByText('حُفظت بيانات الفرع')).toBeVisible();

  // A tax rate, typed in percent and stored as basis points.
  await page.getByRole('button', { name: 'معدل جديد' }).click();
  await page.getByLabel('الاسم بالعربية').fill('ضريبة الخدمة');
  await page.getByLabel('النسبة المئوية (%)').fill('10');
  await page.getByRole('button', { name: 'إنشاء', exact: true }).click();
  await expect(page.getByText('أُنشئ المعدل ضريبة الخدمة')).toBeVisible();
  // The row itself shows the rate beside the name: «ضريبة الخدمة10%».

  // A way to pay, with the stable key the reports will group by.
  await page.getByRole('button', { name: 'طريقة جديدة' }).click();
  await page
    .getByLabel('المفتاح (حروف لاتينية صغيرة وأرقام)')
    .fill('meal_voucher');
  await page.getByLabel('الاسم بالعربية').fill('قسيمة وجبة');
  await page.getByRole('button', { name: 'إنشاء', exact: true }).click();
  await expect(page.getByText('أُنشئت طريقة الدفع قسيمة وجبة')).toBeVisible();

  // A printer on the dummy channel: the system runs before the hardware.
  await page.getByRole('button', { name: 'طابعة جديدة' }).click();
  await page.getByLabel('الاسم', { exact: true }).fill('طابعة الفواتير');
  await page.getByLabel('القناة').selectOption({ label: 'وهمية للتجربة' });
  await page.getByRole('button', { name: 'إنشاء', exact: true }).click();
  await expect(page.getByText('أُنشئت الطابعة طابعة الفواتير')).toBeVisible();

  // A kitchen station, then the screen that shows it, with its link.
  await page.getByRole('button', { name: 'محطة جديدة' }).click();
  await page.getByLabel('الاسم بالعربية').fill('السلطات');
  await page.getByRole('button', { name: 'إنشاء', exact: true }).click();
  await expect(page.getByText('أُنشئت المحطة السلطات')).toBeVisible();

  await page.getByRole('button', { name: 'شاشة جديدة' }).click();
  await page.getByLabel('الاسم', { exact: true }).fill('شاشة السلطات');
  await page.getByLabel('المحطة المعروضة').selectOption({ label: 'السلطات' });
  await page.getByRole('button', { name: 'إنشاء', exact: true }).click();
  await expect(page.getByText('أُنشئت الشاشة شاشة السلطات')).toBeVisible();
  await expect(page.getByText('/kds/').first()).toBeVisible();
});

test('the settings read back the way they were written', async ({ page }) => {
  await signInOwner(page);

  // The branch form opens with the values the first test saved.
  await expect(page.getByLabel('الاسم القانوني')).toHaveValue(LEGAL_NAME);
  await expect(page.getByLabel('ICE')).toHaveValue(ICE);
  await expect(page.getByText('ضريبة الخدمة')).toBeVisible();
  await expect(page.getByText('قسيمة وجبة')).toBeVisible();
  await expect(page.getByText('طابعة الفواتير')).toBeVisible();
  await expect(page.getByText('شاشة السلطات')).toBeVisible();
});

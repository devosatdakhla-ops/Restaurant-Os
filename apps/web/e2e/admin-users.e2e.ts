import { expect, type Page, test } from '@playwright/test';

/**
 * The people flow of M1-9 over the real servers: the owner creates a cashier
 * with a PIN from the dashboard, signs out, and that PIN opens the cashier
 * screen — the whole round trip the task asks for. The seed's PINs (1234 and
 * friends) stay clear of the one the test picks, and the tests run in order
 * (one worker): the sign-in reuses the member the creation made.
 */

const CASHIER_NAME = 'سعاد الكاشير الطرفية';
const CASHIER_PIN = '5599';

async function signInOwner(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('button', { name: 'دخول الإدارة' }).click();
  await page.getByLabel('البريد الإلكتروني').fill('owner@demo.local');
  await page.getByLabel('كلمة المرور').fill('owner-password-1');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/catalog$/);
}

test('the owner creates a cashier whose PIN opens the cashier screen', async ({
  page,
}) => {
  await signInOwner(page);

  // The people section of the dashboard.
  await page.getByRole('link', { name: 'المستخدمون' }).click();
  await expect(page).toHaveURL(/\/admin\/users$/);
  await expect(page.getByRole('heading', { name: 'المستخدمون' })).toBeVisible();

  // The creation: a floor member by PIN, holding the cashier role.
  await page.getByRole('button', { name: 'مستخدم جديد' }).click();
  await page.getByLabel('الاسم').fill(CASHIER_NAME);
  await page.getByLabel('رمز الدخول').fill(CASHIER_PIN);
  // The roles default to the cashier; the owner's checkbox stays untouched.
  await expect(page.getByRole('checkbox', { name: 'كاشير' })).toBeChecked();
  await page.getByRole('button', { name: 'إنشاء', exact: true }).click();

  await expect(page.getByText(`أُنشئ المستخدم ${CASHIER_NAME}`)).toBeVisible();
  // Exact: the success message above carries the name as a substring too.
  await expect(page.getByText(CASHIER_NAME, { exact: true })).toBeVisible();
  // No screen ever shows the PIN back.
  await expect(page.getByText(CASHIER_PIN)).toHaveCount(0);

  // The roles display is on the same page, for reading only — the key rides
  // two built-in roles, so the first chip is the proof.
  await expect(page.getByText('users.write').first()).toBeVisible();

  // The round trip: a fresh visit clears the return-to path the guard saved
  // at sign-out, so the new PIN lands where its roles work: the POS.
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  const pad = page.getByRole('group', { name: 'لوحة الأرقام' });
  for (const digit of CASHIER_PIN) {
    await pad.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'دخول', exact: true }).click();

  await expect(page).toHaveURL(/\/pos$/);
  await expect(page.getByText(CASHIER_NAME)).toBeVisible();
});

test('the owner resets the PIN and the old one stops working', async ({
  page,
}) => {
  await signInOwner(page);
  await page.getByRole('link', { name: 'المستخدمون' }).click();
  await expect(page).toHaveURL(/\/admin\/users$/);

  // The old PIN still opens the floor — until the reset says otherwise.
  const row = page.getByRole('listitem').filter({ hasText: CASHIER_NAME });
  await row.getByRole('button', { name: 'إعادة تعيين الرمز' }).click();
  await page.getByLabel('الرمز الجديد').fill('6677');
  await page.getByRole('button', { name: 'تعيين', exact: true }).click();

  await expect(page.getByText(`أُعيد تعيين رمز ${CASHIER_NAME}`)).toBeVisible();

  // The old PIN is refused; the new one signs in to the same screen.
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  let pad = page.getByRole('group', { name: 'لوحة الأرقام' });
  for (const digit of CASHIER_PIN) {
    await pad.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page.getByText('بيانات الدخول غير صحيحة')).toBeVisible();

  pad = page.getByRole('group', { name: 'لوحة الأرقام' });
  await pad.getByRole('button', { name: 'مسح' }).click();
  for (const digit of '6677') {
    await pad.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await expect(page.getByText(CASHIER_NAME)).toBeVisible();
});

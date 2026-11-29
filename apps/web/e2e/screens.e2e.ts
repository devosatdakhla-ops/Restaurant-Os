import { expect, type Page, test } from '@playwright/test';

/**
 * The first end-to-end pass over the real servers: the production API bundle
 * on a throwaway PGlite (seeded with the demo restaurant), and the built
 * screens. The seed's sign-ins are the cast: هدى الكاشير with PIN 1234, and
 * سليم المالك with owner@demo.local / owner-password-1.
 */

async function signInByPin(page: Page, pin: string) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  const pad = page.getByRole('group', { name: 'لوحة الأرقام' });
  for (const digit of pin) {
    await pad.getByRole('button', { name: digit, exact: true }).click();
  }
  // The enter button is the pad's submit, beside the keypad group, not in it.
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
}

test('the cashier signs in by PIN and the cashier screen opens', async ({
  page,
}) => {
  await signInByPin(page, '1234');

  await expect(page).toHaveURL(/\/pos$/);
  await expect(page.getByText('هدى الكاشير')).toBeVisible();
  // The floor screen is real since M2-13: the menu grid and the cart panel.
  await expect(page.getByRole('region', { name: 'المنيو' })).toBeVisible();
  await expect(
    page.getByRole('complementary', { name: 'السلة' }),
  ).toBeVisible();
});

test('management signs in by e-mail and the dashboard skeleton opens', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('button', { name: 'دخول الإدارة' }).click();
  await page.getByLabel('البريد الإلكتروني').fill('owner@demo.local');
  await page.getByLabel('كلمة المرور').fill('owner-password-1');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();

  await expect(page).toHaveURL(/\/admin\/catalog$/);
  await expect(page.getByText('سليم المالك')).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'لوحة التحكم' }),
  ).toBeVisible();
});

test('the cashier is refused at the dashboard and sent back to their screen', async ({
  page,
}) => {
  await signInByPin(page, '1234');
  await expect(page).toHaveURL(/\/pos$/);

  await page.goto('/admin');

  await expect(page.getByText('لا تملك صلاحية هذه الشاشة')).toBeVisible();
  await page.getByRole('button', { name: 'العودة إلى شاشتك' }).click();
  await expect(page).toHaveURL(/\/pos$/);
});

test('the session survives a reload and ends with sign-out', async ({
  page,
}) => {
  await signInByPin(page, '1234');
  await expect(page).toHaveURL(/\/pos$/);

  await page.reload();
  // The cookie carries the session: no entrance, straight back to work.
  await expect(page).toHaveURL(/\/pos$/);
  await expect(page.getByText('هدى الكاشير')).toBeVisible();

  await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
  await expect(page).toHaveURL(/\/login$/);
});

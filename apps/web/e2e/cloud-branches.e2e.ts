import { expect, type Page, test } from '@playwright/test';

/**
 * The cloud's branches flow of M4-7, over the real cloud server: the owner
 * creates a branch, reads the one-time code the creation answers with, and
 * the branches list shows the new branch unpaired — the state its screen
 * holds until a branch server spends the code. The setup's owner signs in,
 * and the code never comes back after the dialog closes.
 */

async function signInOwner(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('button', { name: 'دخول الإدارة' }).click();
  await page.getByLabel('البريد الإلكتروني').fill('owner@cloud.local');
  await page.getByLabel('كلمة المرور').fill('cloud-owner-password-1');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/catalog$/);
}

test('the owner creates a branch, reads its code once, and the list remembers it', async ({
  page,
}) => {
  await signInOwner(page);

  // The branches section of the cloud's dashboard.
  await page.getByRole('link', { name: 'الفروع' }).click();
  await expect(page).toHaveURL(/\/admin\/branches$/);
  await expect(page.getByRole('heading', { name: 'الفروع' })).toBeVisible();
  await expect(page.getByText('لا فرع بعد: أنشئ فرعك الأول')).toBeVisible();

  // The creation: a name and its printable code.
  await page.getByRole('button', { name: 'إنشاء فرع' }).click();
  await page.getByLabel('اسم الفرع').fill('فرع الوادي');
  await page.getByLabel(/كود الفرع/).fill('WA1');
  await page.getByRole('button', { name: 'إنشاء', exact: true }).click();

  // The one-time code, shown once, over its expiry.
  await expect(page.getByText(/رمز ربط «فرع الوادي»/)).toBeVisible();
  const code = (await page.getByTestId('pairing-code').textContent()) ?? '';
  expect(code).toMatch(
    /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/,
  );

  // Dismissed, it never comes back: the list carries the branch unpaired.
  await page.getByRole('button', { name: 'أغلقتُه' }).click();
  await expect(page.getByText(code, { exact: true })).toHaveCount(0);
  await expect(page.getByText('فرع الوادي').first()).toBeVisible();
  await expect(page.getByText('غير مرتبط').first()).toBeVisible();

  // A second branch for the road: the list holds them both.
  await page.getByRole('button', { name: 'إنشاء فرع' }).click();
  await page.getByLabel('اسم الفرع').fill('فرع البحر');
  await page.getByLabel(/كود الفرع/).fill('SA1');
  await page.getByRole('button', { name: 'إنشاء', exact: true }).click();
  await expect(page.getByText(/رمز ربط «فرع البحر»/)).toBeVisible();
  await page.getByRole('button', { name: 'أغلقتُه' }).click();
  await expect(page.getByText('فرع البحر').first()).toBeVisible();
  // The branches list holds two rows: the nav's list items are not these.
  expect(
    await page
      .getByRole('list', { name: 'الفروع' })
      .getByRole('listitem')
      .count(),
  ).toBe(2);
});

import { expect, type Page, test } from '@playwright/test';

/**
 * The management flow of M1-6 over the real servers: the owner signs in, the
 * dashboard opens on the menu, and a category then an item are created through
 * the real dialogs, the way the manager works. The demo seed carries no menu
 * and no tax rate, so the default rate is staged through the API with the
 * session the browser already holds — an item needs a rate to charge. The
 * tests run in order (one worker): the toggle reuses the item of the first.
 */

async function signInOwner(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('button', { name: 'دخول الإدارة' }).click();
  await page.getByLabel('البريد الإلكتروني').fill('owner@demo.local');
  await page.getByLabel('كلمة المرور').fill('owner-password-1');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/catalog$/);
}

test('the manager creates a category then an item from the dashboard', async ({
  page,
}) => {
  await signInOwner(page);

  // The category first: the item dialog needs one to point at.
  await page.getByRole('button', { name: 'فئة جديدة' }).click();
  await page.getByLabel('الاسم بالعربية').fill('مشروبات الليمون');
  await page.getByRole('button', { name: 'إنشاء', exact: true }).click();
  await expect(page.getByText('أُنشئت الفئة')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'مشروبات الليمون' }),
  ).toBeVisible();

  // The seed carries no tax rate: the default one is staged by the API, and
  // the page reads it again after a reload.
  await page.request.post('/api/v1/tax-rates', {
    data: {
      name: { ar: 'ضريبة عامة', fr: 'TVA 20%' },
      rateBp: 2000,
      isDefault: true,
    },
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'صنف جديد' })).toBeEnabled();

  await page.getByRole('button', { name: 'صنف جديد' }).click();
  await page.getByLabel('الاسم بالعربية').fill('ليموناضة باردة');
  // Exact: the page toolbar's category filter shares the label's prefix.
  await page
    .getByLabel('الفئة', { exact: true })
    .selectOption({ label: 'مشروبات الليمون' });
  await page.getByLabel('السعر بالدرهم').fill('14.50');
  await page.getByRole('button', { name: 'إنشاء', exact: true }).click();

  await expect(page.getByText('أُنشئ الصنف')).toBeVisible();
  await expect(page.getByText('ليموناضة باردة')).toBeVisible();
  await expect(page.getByText('14,50 د.م.')).toBeVisible();
});

test('the sold-out toggle flips an item straight from the list', async ({
  page,
}) => {
  await signInOwner(page);

  const toggle = page.getByRole('button', {
    name: 'تعليم ليموناضة باردة نافداً',
  });
  await expect(toggle).toBeVisible();
  await toggle.click();

  await expect(page.getByText('صار الصنف نافداً')).toBeVisible();
  await expect(page.getByText('نفد', { exact: true })).toBeVisible();

  // And back: the same button now says the item returns to the menu.
  await page
    .getByRole('button', { name: 'إعادة ليموناضة باردة متوفراً' })
    .click();
  await expect(page.getByText('عاد الصنف متوفراً')).toBeVisible();
  await expect(page.getByText('نفد', { exact: true })).toHaveCount(0);
});

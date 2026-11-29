import { expect, type Page, test } from '@playwright/test';

/**
 * The item editor of M1-7 over the real servers: the owner opens the item the
 * dashboard test created, edits its price and description, uploads an image
 * through the real upload route, saves, and the reload shows the editor
 * carrying the same facts. The tests run in order (one worker): this file
 * follows admin-catalog.e2e.ts, whose item is the one being edited.
 */

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function signInOwner(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('button', { name: 'دخول الإدارة' }).click();
  await page.getByLabel('البريد الإلكتروني').fill('owner@demo.local');
  await page.getByLabel('كلمة المرور').fill('owner-password-1');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/catalog$/);
}

test('the manager edits an item, uploads its image, and the save holds', async ({
  page,
}) => {
  await signInOwner(page);

  // The list opens the editor: the link is the item's name.
  await page.getByRole('link', { name: 'تحرير ليموناضة باردة' }).click();
  await expect(page).toHaveURL(/\/admin\/catalog\/items\//);
  await expect(
    page.getByRole('heading', { name: 'تحرير الصنف' }),
  ).toBeVisible();

  // The prefilled price previews its own tax split.
  const priceField = page.getByLabel('السعر بالدرهم (شامل الضريبة)');
  await expect(priceField).toHaveValue('14.50');
  await expect(page.getByRole('status').last()).toContainText('السعر النهائي');

  await priceField.fill('16.00');
  await page.getByLabel('الوصف بالعربية').fill('ليموناضة طازجة بالنعناع');

  // The image rides the real upload route, then the item carries its URL.
  await page.getByLabel('اختر صورة').setInputFiles({
    name: 'lemon.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  });
  await expect(page.getByText('رُفعت الصورة. لا تنسَ الحفظ')).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'معاينة صورة الصنف' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'حفظ' }).click();
  await expect(page.getByText('حُفظ الصنف')).toBeVisible();

  // The editor reads back what it wrote.
  await page.reload();
  await expect(page.getByLabel('السعر بالدرهم (شامل الضريبة)')).toHaveValue(
    '16.00',
  );
  await expect(page.getByLabel('الوصف بالعربية')).toHaveValue(
    'ليموناضة طازجة بالنعناع',
  );
  await expect(
    page.getByRole('img', { name: 'معاينة صورة الصنف' }),
  ).toBeVisible();
});

test('the editor archives without a delete and restores', async ({ page }) => {
  await signInOwner(page);

  await page.getByRole('link', { name: 'تحرير ليموناضة باردة' }).click();
  await expect(
    page.getByRole('heading', { name: 'تحرير الصنف' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'أرشفة الصنف' }).click();
  await expect(page.getByText('أُرشف الصنف')).toBeVisible();
  await expect(page.getByText('مؤرشف', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'استعادة الصنف' }).click();
  await expect(page.getByText('استُعيد الصنف')).toBeVisible();
});

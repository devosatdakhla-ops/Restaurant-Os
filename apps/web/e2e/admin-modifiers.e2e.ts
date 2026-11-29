import { expect, type Page, test } from '@playwright/test';

/**
 * The questions and the meals of M1-8 over the real servers: the owner builds
 * a modifier group with an answer, attaches it to the item the earlier test
 * created, then builds a meal and tries to feed it to itself — and the
 * server's refusal arrives in the manager's language. The tests run in order
 * (one worker) and follow admin-item-editor.e2e.ts.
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

test('the manager builds a question, attaches it to an item, and saves', async ({
  page,
}) => {
  await signInOwner(page);

  await page.getByRole('link', { name: 'الخيارات' }).click();
  await page.getByRole('button', { name: 'مجموعة جديدة' }).click();
  await page.getByLabel('الاسم بالعربية').fill('الحجم');
  await page.getByLabel('أدنى اختيار').fill('1');
  await page.getByRole('button', { name: 'حفظ المجموعة' }).click();
  await expect(page.getByText('أُنشئت المجموعة')).toBeVisible();

  await page.getByRole('button', { name: 'خيار جديد' }).click();
  await page.getByLabel('الاسم بالعربية').fill('كبير');
  await page.getByLabel('السعر الإضافي بالدرهم').fill('3.00');
  await page.getByRole('button', { name: 'إضافة الخيار' }).click();
  await expect(page.getByText('أُنشئ الخيار')).toBeVisible();
  await expect(page.getByText('كبير')).toBeVisible();

  // The question is attached from the item editor, where it belongs.
  await page.getByRole('link', { name: 'الأصناف' }).click();
  await page.getByRole('link', { name: 'تحرير ليموناضة باردة' }).click();
  await page.getByText('أسئلة الصنف').waitFor();
  await page.getByRole('button', { name: 'أرفق «الحجم»' }).click();
  await page.getByRole('button', { name: 'حفظ' }).click();
  await expect(page.getByText('حُفظ الصنف')).toBeVisible();
});

test('the meal refuses itself in plain words', async ({ page }) => {
  await signInOwner(page);

  await page.getByRole('link', { name: 'الوجبات' }).click();

  // The meal dialog needs a rate to charge: this file may run on a server
  // where the catalog file did not stage one, so the default is staged here.
  const rates = await page.request.get('/api/v1/tax-rates');
  if ((await rates.json()).length === 0) {
    await page.request.post('/api/v1/tax-rates', {
      data: {
        name: { ar: 'ضريبة عامة', fr: 'TVA 20%' },
        rateBp: 2000,
        isDefault: true,
      },
    });
  }

  await page.getByRole('button', { name: 'وجبة جديدة' }).click();
  await page.getByLabel('الاسم بالعربية').fill('وجبة الغداء');
  await page.getByLabel('الفئة').selectOption({ label: 'مشروبات الليمون' });
  const priceBox = page.getByRole('textbox', {
    name: 'السعر بالدرهم (شامل الضريبة)',
  });
  await priceBox.fill('45.00');
  // The controlled field must hold what was typed before the submit runs.
  await expect(priceBox).toHaveValue('45.00');
  await page.getByRole('button', { name: 'إنشاء الوجبة' }).click();
  // The goal is the meal on the server; the status line is secondary.
  await expect
    .poll(
      async () => {
        const combos = await page.request.get('/api/v1/combos');
        const list = (await combos.json()) as { name: { ar: string } }[];
        return list.some((combo) => combo.name.ar === 'وجبة الغداء');
      },
      { timeout: 10_000 },
    )
    .toBe(true);

  // The manager picks the meal itself as a part: the server says no, and the
  // message names the rule.
  await page.getByLabel('إضافة مكوّن').selectOption({ label: 'وجبة الغداء' });
  await page.getByRole('button', { name: 'أضف' }).click();
  await expect(
    page.getByText('لا يمكن لوجبة أن تكون مكوّناً في وجبة — ولا في نفسها'),
  ).toBeVisible();
});

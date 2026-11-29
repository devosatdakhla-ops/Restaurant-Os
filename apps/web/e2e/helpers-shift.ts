import { type APIRequestContext, expect, type Page } from '@playwright/test';

/**
 * عيّنةُ اختباراتِ الوردية (M3-6 وM3-9): صنفٌ بسيطٌ بلا أسئلةٍ يُضاف
 * بنقرةٍ واحدة، وطارئةُ نقدٍ، وطابعةُ فواتيرٍ وهمية. الخادمُ واحدٌ مزروع
 * ببذرة العرض لكل المقاعد، فكلُّ خطوةٍ تبحث عن الموجود باسمه أولاً.
 */

/** رمزُ الكاشير (هدى) ورمزُ مدير الفرع (رشيد) في بذرة العرض. */
export const CASHIER_PIN = '1234';
export const MANAGER_PIN = '3456';

/** اسم الصنف البسيط، وطارئةُ النقد، وطابعةُ الفواتير. */
export const SIMPLE_ITEM_NAME = 'قهوة الوردية';

async function ownerCookie(request: APIRequestContext): Promise<string> {
  const response = await request.post('/api/v1/auth/password', {
    data: { email: 'owner@demo.local', password: 'owner-password-1' },
  });
  expect(response.ok()).toBeTruthy();
  return (response.headers()['set-cookie'] ?? '').split(';')[0] ?? '';
}

async function apiPost(
  request: APIRequestContext,
  cookie: string,
  path: string,
  data: unknown,
): Promise<Record<string, unknown>> {
  // الطريقةُ صريحةٌ هنا: fetch بلا method يعني GET فيجيب قائمةً لا إنشاءً
  // فتنفلت العيّنةُ كلُّها بصمت (M3-6).
  const response = await request.fetch(path, {
    data,
    headers: { cookie },
    method: 'POST',
  });
  expect(response.ok(), `POST ${path} → ${await response.text()}`).toBeTruthy();
  return (await response.json()) as Record<string, unknown>;
}

/** يقرأ قائمة مسارٍ ويعيد الصف الذي يحمل الاسم العربي، أو undefined. */
async function findByName(
  request: APIRequestContext,
  cookie: string,
  path: string,
  name: string,
): Promise<Record<string, unknown> | undefined> {
  const rows = (await (
    await request.get(path, { headers: { cookie } })
  ).json()) as Array<Record<string, unknown>>;
  return rows.find((row) => {
    const candidate = row.name as { ar?: string } | string | undefined;
    const ar = typeof candidate === 'string' ? candidate : candidate?.ar;
    return ar === name;
  });
}

/** يُجهّز صنفاً بسيطاً بلا أسئلةٍ وطابعةَ فواتيرٍ وهمية، ويجيب معرّفَيْهما. */
export async function seedShiftFixture(
  request: APIRequestContext,
): Promise<void> {
  const cookie = await ownerCookie(request);

  let rate = await findByName(
    request,
    cookie,
    '/api/v1/tax-rates',
    'ضريبة عامة',
  );
  if (rate === undefined) {
    rate = await apiPost(request, cookie, '/api/v1/tax-rates', {
      name: { ar: 'ضريبة عامة', fr: 'TVA 20%' },
      rateBp: 2000,
      isDefault: true,
    });
  }

  let category = await findByName(
    request,
    cookie,
    '/api/v1/categories',
    'الأساسية',
  );
  if (category === undefined) {
    category = await apiPost(request, cookie, '/api/v1/categories', {
      name: { ar: 'الأساسية', fr: 'Principale' },
    });
  }

  const item = await findByName(
    request,
    cookie,
    '/api/v1/items',
    SIMPLE_ITEM_NAME,
  );
  if (item === undefined) {
    await apiPost(request, cookie, '/api/v1/items', {
      name: { ar: SIMPLE_ITEM_NAME, fr: 'Café' },
      categoryId: category.id,
      price: 1500,
      taxRateId: rate.id,
    });
  }

  const tender = await findByName(
    request,
    cookie,
    '/api/v1/tender-types',
    'نقداً',
  );
  if (tender === undefined) {
    await apiPost(request, cookie, '/api/v1/tender-types', {
      key: 'cash',
      name: { ar: 'نقداً' },
      kind: 'cash',
      opensDrawer: true,
    });
  }

  const printer = await findByName(
    request,
    cookie,
    '/api/v1/printers',
    'طابعة تقارير الوردية',
  );
  if (printer === undefined) {
    await apiPost(request, cookie, '/api/v1/printers', {
      // اسماً خاصاً بعيّنة الوردية: «طابعة الفواتير» محفوظةٌ لعيّنة
      // الإعدادات فيقرأها اختبارُ العودةِ اسماً واحداً لا اسماً بإخوته.
      name: 'طابعة تقارير الوردية',
      channel: 'dummy',
      purpose: 'receipt',
      isDefault: true,
    });
  }
}

/** دخولُ الأرضية بلوحة الأرقام: نفسُ موعدِ انتظار ملف التدفق الكامل. */
export async function signInByPin(page: Page, pin: string): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  const pad = page.getByRole('group', { name: 'لوحة الأرقام' });
  for (const digit of pin) {
    await pad.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
}

/**
 * دخولٌ بجانب الـAPI على قارورة الطلب نفسِها: قراءاتُ الطابورِ والدفترِ
 * لا تتشارك كوكي المتصفح، فتجلب جلستَها الخاصة برمزٍ معروفٍ وجهازٍ جديد.
 */
export async function signInByPinApi(
  request: APIRequestContext,
  pin: string,
): Promise<string> {
  const response = await request.post('/api/v1/auth/pin', {
    data: { pin, deviceId: crypto.randomUUID() },
  });
  expect(response.ok(), `PIN sign-in → ${await response.text()}`).toBeTruthy();
  return (response.headers()['set-cookie'] ?? '').split(';')[0] ?? '';
}

/** حالةُ مهمةٍ في الطابور بنوعها، أو none إن لم توجد. */
export async function jobStatusOf(
  request: APIRequestContext,
  kind: string,
  cookie: string,
): Promise<string> {
  const jobs = (await (
    await request.get('/api/v1/print-jobs', { headers: { cookie } })
  ).json()) as Array<{
    kind: string;
    status: string;
  }>;
  return Array.isArray(jobs)
    ? (jobs.find((job) => job.kind === kind)?.status ?? 'none')
    : 'unreachable';
}

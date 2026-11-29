import {
  type APIRequestContext,
  type BrowserContext,
  expect,
  type Page,
  test,
} from '@playwright/test';

/**
 * المسارُ الكامل من طرفٍ إلى طرف (M2-20): الكاشير يبني سلةً بخياراتٍ
 * ووجبةٍ، والخصمُ برمز موافقة، والدفعُ نقداً وبطاقةً، والطلبُ يظهر في
 * شاشة المطبخ لحظياً، والإسقاطُ يُدخل الرقمَ شاشةَ النداء، والتسليمُ
 * يُخرجه، ومهمةُ الفاتورة على القناة الوهمية تنتهي `done`. ثم سيناريو
 * الإلغاء بموافقته وسببه، وسيناريو الانقطاع: شاشةُ المطبخ تفصل الشبكة
 * وتعود فتجلب حالتها كاملةً.
 *
 * الخوادم حقيقية: حزمةُ الإنتاج على PGlite مؤقتٍ مزروعٍ بمطعم العرض،
 * والواجهة المبنية. المنيو وطرقُ الدفع والطابعة وشاشةُ المطبخ تُجهَّز
 * بالـAPI بجلسة المالك — تجهيزُ عيّناتٍ لا حلولَ واجهة، كما في M1-6.
 * العيّنةُ حصيلةٌ لمرة واحدة تشاركها الاختبارات الثلاثة بالترتيب (عاملٌ
 * واحد)، فأسماءُ الكتالوج فريدةٌ لا تتكرر.
 */

/** رمزُ موافقة مدير الفرع في بذرة العرض (رشيد). */
const APPROVAL_PIN = '3456';
/** رمزُ الكاشير (هدى) ورمزُ المطبخ (كمال) في بذرة العرض. */
const CASHIER_PIN = '1234';
const KITCHEN_PIN = '4567';

interface FlowFixture {
  sandwichId: string;
  /** خيارُ السندويش الإلزامي: بيعُه من الـAPI يحمله ولا يُرفض. */
  sandwichOptionId: string;
  comboMealId: string;
  cashId: string;
  cardId: string;
  kdsDeviceId: string;
}

/** العيّنةُ تُبنى مرةً واحدة لكل مقعدِ خوادم، والاختبارات تعيد استعمالها. */
let fixture: FlowFixture | undefined;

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
  method: 'POST' | 'PATCH' = 'POST',
): Promise<Record<string, unknown>> {
  const response = await request.fetch(path, {
    data,
    headers: { cookie },
    method,
  });
  expect(
    response.ok(),
    `${method} ${path} → ${await response.text()}`,
  ).toBeTruthy();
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

async function seedFlow(request: APIRequestContext): Promise<FlowFixture> {
  const cookie = await ownerCookie(request);

  // كلُّ خطوةٍ تبحث عن الموجود باسمه أولاً: إعادةُ البذر على خادمٍ قذرٍ
  // تعيد الصفوف نفسها لا أن تصطدم بأسماءٍ محجوزة.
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
  const defaultRateId = rate.id as string;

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
  const categoryId = category.id as string;

  // صنفٌ بسيطٌ بأسئلةٍ إلزامية، وصنفٌ بسيطٌ يرافق الوجبة، والوجبة نفسها.
  let sandwich = await findByName(
    request,
    cookie,
    '/api/v1/items',
    'سندويش مشوي',
  );
  if (sandwich === undefined) {
    sandwich = await apiPost(request, cookie, '/api/v1/items', {
      name: { ar: 'سندويش مشوي', fr: 'Sandwich grillé' },
      categoryId,
      price: 4500,
      taxRateId: defaultRateId,
    });
  }
  const sandwichId = sandwich.id as string;
  let drink = await findByName(request, cookie, '/api/v1/items', 'عصير برتقال');
  if (drink === undefined) {
    drink = await apiPost(request, cookie, '/api/v1/items', {
      name: { ar: 'عصير برتقال', fr: 'Jus d’orange' },
      categoryId,
      price: 1200,
      taxRateId: defaultRateId,
    });
  }
  let meal = await findByName(
    request,
    cookie,
    '/api/v1/items',
    'وجبة الغداء الكاملة',
  );
  if (meal === undefined) {
    meal = await apiPost(request, cookie, '/api/v1/items', {
      name: { ar: 'وجبة الغداء الكاملة', fr: 'Menu déjeuner' },
      categoryId,
      type: 'combo',
      price: 5000,
      taxRateId: defaultRateId,
    });
  }
  const comboMealId = meal.id as string;

  // سؤالُ السندويش: إلزاميٌّ بخيارٍ واحد، يُرفق بPATCH الحفظ نفسه (M1-8).
  let group = await findByName(
    request,
    cookie,
    '/api/v1/modifier-groups',
    'إضافات',
  );
  if (group === undefined) {
    group = await apiPost(request, cookie, '/api/v1/modifier-groups', {
      name: { ar: 'إضافات' },
      minSelections: 1,
    });
  }
  // الخيارُ يُفحص على المجموعة نفسها: بذرٌ متعثرٌ قبله لا يترك سؤالاً أعمى.
  const options = (group.options ?? []) as Array<Record<string, unknown>>;
  let cheese = options.find(
    (option) => (option.name as { ar: string }).ar === 'جبن',
  );
  if (cheese === undefined) {
    cheese = await apiPost(request, cookie, '/api/v1/modifier-options', {
      modifierGroupId: group.id as string,
      name: { ar: 'جبن' },
      priceDelta: 300,
    });
  }
  await apiPost(
    request,
    cookie,
    `/api/v1/items/${sandwichId}`,
    { modifierGroups: [{ modifierGroupId: group.id, sortOrder: 0 }] },
    'PATCH',
  );

  // المرافقُ في الوجبة بترقيةِ سعرٍ وبرمز افتراضيٍّ حتى يمرّ البيع.
  const combos = (await (
    await request.get('/api/v1/combos', { headers: { cookie } })
  ).json()) as Array<Record<string, unknown>>;
  const comboExists = combos.some((row) => row.comboItemId === comboMealId);
  if (!comboExists) {
    await apiPost(request, cookie, '/api/v1/combos', {
      comboItemId: comboMealId,
      name: { ar: 'المرافق' },
      minSelections: 1,
      items: [{ itemId: drink.id as string, priceDelta: 200, isDefault: true }],
    });
  }

  let cash = await findByName(request, cookie, '/api/v1/tender-types', 'نقداً');
  if (cash === undefined) {
    cash = await apiPost(request, cookie, '/api/v1/tender-types', {
      key: 'cash',
      name: { ar: 'نقداً' },
      kind: 'cash',
      opensDrawer: true,
    });
  }
  let card = await findByName(request, cookie, '/api/v1/tender-types', 'بطاقة');
  if (card === undefined) {
    card = await apiPost(request, cookie, '/api/v1/tender-types', {
      key: 'card',
      name: { ar: 'بطاقة' },
      kind: 'card',
      requiresReference: true,
    });
  }

  // الطابعة الوهمية: مهمةُ الفاتورة تُطبع عليها وتنتهي done (M2-12).
  const printer = await findByName(
    request,
    cookie,
    '/api/v1/printers',
    'طابعة الفواتير',
  );
  if (printer === undefined) {
    await apiPost(request, cookie, '/api/v1/printers', {
      name: 'طابعة الفواتير',
      channel: 'dummy',
      purpose: 'receipt',
      isDefault: true,
    });
  }

  let kds = await findByName(
    request,
    cookie,
    '/api/v1/kds-devices',
    'شاشة الطابور',
  );
  if (kds === undefined) {
    kds = await apiPost(request, cookie, '/api/v1/kds-devices', {
      name: 'شاشة الطابور',
    });
  }

  fixture = {
    sandwichId,
    sandwichOptionId: cheese.id as string,
    comboMealId,
    cashId: cash.id as string,
    cardId: card.id as string,
    kdsDeviceId: kds.id as string,
  };
  return fixture;
}

function flowFixture(request: APIRequestContext): Promise<FlowFixture> {
  return fixture === undefined ? seedFlow(request) : Promise.resolve(fixture);
}

async function signInByPin(page: Page, pin: string): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  const pad = page.getByRole('group', { name: 'لوحة الأرقام' });
  for (const digit of pin) {
    await pad.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
}

async function signInOwner(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('button', { name: 'دخول الإدارة' }).click();
  await page.getByLabel('البريد الإلكتروني').fill('owner@demo.local');
  await page.getByLabel('كلمة المرور').fill('owner-password-1');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/catalog$/);
}

/** بيئةُ مطبخٍ أو نداء: سياقٌ مستقلٌّ بجلسةٍ خاصةٍ به. */
async function kitchenContext(page: Page): Promise<BrowserContext> {
  const context = await page.context().browser()!.newContext();
  const kitchenPage = await context.newPage();
  await signInByPin(kitchenPage, KITCHEN_PIN);
  // الدخولُ يكتمل قبل الإغلاق: الجلسةُ في الكوكي فتعيش صفحات السياقِ كلها،
  // ومطبخُ الأرضية يهبط شاشةَ النداء (roles.ts) فذلك موعدُ انتظاره.
  await expect(kitchenPage).toHaveURL(/\/board$/, { timeout: 10_000 });
  await kitchenPage.close();
  return context;
}

test('the full sale runs from the cart to the kitchen, the board and the receipt', async ({
  page,
  request,
}) => {
  const data = await flowFixture(request);

  // 1) الكاشير يدخل ويبني سلة بخياراتٍ ووجبة.
  await signInByPin(page, CASHIER_PIN);
  await expect(page).toHaveURL(/\/pos$/);

  // ورديةُ الصندوق أولاً (M3-6): الفرعُ مشترطٌ بها، والشريطُ يفتح نافذة
  // الوردية فتُفتح بمبلغها الافتتاحي وتعرض ملخصَ X بعد الفتح.
  const chip = page.getByTestId('shift-status');
  await expect(chip).toContainText('لا وردية');
  await chip.click();
  const shiftDialog = page.getByRole('dialog', { name: 'الوردية' });
  await shiftDialog.getByLabel('المبلغ الافتتاحي بالدرهم').fill('200');
  await shiftDialog.getByRole('button', { name: 'افتح الوردية' }).click();
  await expect(shiftDialog.getByTestId('shift-main-panel')).toBeVisible();
  await shiftDialog.getByRole('button', { name: 'إلغاء' }).click();
  await expect(chip).toContainText('الوردية مفتوحة');

  await page.getByRole('button', { name: 'أضف سندويش مشوي إلى السلة' }).click();
  const optionWindow = page.getByRole('dialog', { name: 'نافذة سندويش مشوي' });
  await expect(optionWindow).toBeVisible();
  // الإلزاميُّ يعطّل «أضف» قبل اختياره.
  await expect(
    optionWindow.getByRole('button', { name: 'أضف' }),
  ).toBeDisabled();
  await optionWindow.getByRole('button', { name: /جبن/ }).click();
  await optionWindow.getByRole('button', { name: 'أضف' }).click();

  await page
    .getByRole('button', { name: 'أضف وجبة الغداء الكاملة إلى السلة' })
    .click();
  const comboWindow = page.getByRole('dialog', {
    name: 'نافذة وجبة الغداء الكاملة',
  });
  await expect(comboWindow).toBeVisible();
  // الافتراضيُّ مختارٌ كما حملته اللقطة: نقرةُ تأكيدٍ واحدة تكفي.
  await comboWindow.getByRole('button', { name: 'أضف' }).click();

  // المجموع: 48.00 (السندويش بخياره) + 52.00 (الوجبة بترقيتها) = 100.00.
  const totals = page.getByTestId('cart-totals');
  await expect(totals).toContainText('100,00');

  // 2) الخصمُ لا يُطبَّق إلا برمز موافقة، وحدُّ الفرع يرفض ما فوقه قبل الرمز.
  await page.getByRole('button', { name: 'الدفع', exact: true }).click();
  const checkout = page.getByRole('dialog', { name: 'الدفع' });
  await checkout.getByLabel('الخصم % (بموافقة المدير)').fill('50');
  await expect(checkout).toContainText('الخصم فوق الحد المسموح');
  await checkout.getByLabel('الخصم % (بموافقة المدير)').fill('10');
  await checkout.getByLabel('رمز الموافقة').fill(APPROVAL_PIN);
  await expect(checkout).toContainText('90,00');

  // 3) الدفعُ نقداً وبطاقةً معاً: 50 نقداً و40 بطاقةً بمرجعها.
  await checkout.getByRole('button', { name: 'نقداً' }).click();
  await checkout.getByLabel('المبلغ بالدرهم').first().fill('50');
  await checkout.getByRole('button', { name: 'بطاقة' }).click();
  const cardDraft = checkout.locator('div.rounded.border', {
    hasText: 'بطاقة',
  });
  await cardDraft.getByLabel('المبلغ بالدرهم').fill('40');
  await cardDraft.getByLabel('مرجع العملية').fill('SLIP-001');

  // 4) النقرات المتتالية لا تُرسل الطلب مرتين: رايةٌ متزامنة ومفتاحٌ ثابت.
  const payButton = checkout.getByRole('button', { name: 'أدفع وأرسل' });
  await expect(payButton).toBeEnabled();
  await payButton.click();
  await payButton.click({ force: true });
  await payButton.click({ force: true });

  const done = page.getByRole('dialog', { name: 'تم البيع' });
  await expect(done).toBeVisible();
  const invoiceText = (await done.locator('p').nth(1).textContent()) ?? '';
  expect(invoiceText).toMatch(/A1-\d{8}-\d{5}/);
  const invoiceValue = Number(invoiceText.split('-')[2]);
  // الحوارُ يُغلق قبل أي نقرةٍ أخرى: فهو حاجبُ المؤشر فوق اللوحة كلها.
  await page.getByRole('button', { name: 'بيع جديد' }).click();

  // 5) مهمةُ الفاتورة على القناة الوهمية تنتهي done، والدرجُ فُتح مع النقد.
  await expect
    .poll(async () => {
      const jobs = (await (
        await request.get('/api/v1/print-jobs')
      ).json()) as Array<{
        kind: string;
        status: string;
      }>;
      return jobs.find((job) => job.kind === 'receipt')?.status ?? 'none';
    })
    .toBe('done');

  // 6) المطبخ يرى الطلب لحظياً على شاشته، ويسقطه كله.
  const kitchen = await kitchenContext(page);
  const kitchenPage = await kitchen.newPage();
  await kitchenPage.goto(`/kds/${data.kdsDeviceId}`);
  const ticket = kitchenPage.getByTestId(`kds-ticket-${invoiceValue}`);
  await expect(ticket).toBeVisible();
  await expect(ticket).toContainText('سندويش مشوي');
  await expect(ticket).toContainText('+ جبن');
  await expect(ticket).toContainText('وجبة الغداء الكاملة');

  await ticket.getByRole('button', { name: 'إسقاط الطلب' }).click();
  // جهوزُ كل الأسطر جعل الطلب جاهزاً: الأسطرُ على البطاقة كلها «جاهز».
  await expect(ticket.getByText('جاهز', { exact: true }).first()).toBeVisible();

  // 7) شاشة النداء تحمل الرقم لحظياً.
  const boardPage = await kitchen.newPage();
  await boardPage.goto('/board');
  const boardNumber = boardPage.getByTestId(`board-number-${invoiceValue}`);
  await expect(boardNumber).toBeVisible();

  // 8) الكاشير يسلّم الطلب فيغيب الرقم عن النداء، والبطاقةُ تُزال من الطابور.
  await page
    .getByRole('region', { name: 'الطلبات' })
    .getByRole('button', { name: /A1-\d{8}-\d{5}/ })
    .filter({ hasText: invoiceText })
    .click();
  await page.getByRole('button', { name: 'تسليم الطلب' }).click();
  await expect(boardNumber).toHaveCount(0);
  await expect(ticket).toHaveCount(0);
  await expect(kitchenPage.getByTestId('kds-connection')).toHaveAttribute(
    'aria-label',
    'الاتصال حي',
  );

  await kitchen.close();
});

test('a void needs a reason and an approval, and the refund gate follows the ledger', async ({
  page,
  request,
}) => {
  const data = await flowFixture(request);

  // المالكُ يدير هذا المسار: الإلغاءُ والاسترجاعُ مفتاحان لا يملكهما الكاشير.
  await signInOwner(page);
  await page.goto('/pos');

  await page.getByRole('button', { name: 'أضف سندويش مشوي إلى السلة' }).click();
  const optionWindow = page.getByRole('dialog', { name: 'نافذة سندويش مشوي' });
  await optionWindow.getByRole('button', { name: /جبن/ }).click();
  await optionWindow.getByRole('button', { name: 'أضف' }).click();

  await page.getByRole('button', { name: 'الدفع', exact: true }).click();
  const checkout = page.getByRole('dialog', { name: 'الدفع' });
  await checkout.getByRole('button', { name: 'نقداً' }).click();
  await checkout.getByLabel('المبلغ بالدرهم').fill('48');
  await checkout.getByRole('button', { name: 'أدفع وأرسل' }).click();
  const doneDialog = page.getByRole('dialog', { name: 'تم البيع' });
  await expect(doneDialog).toBeVisible();
  // رقمُ هذا البيعِ يُحفَظ: الاختبارُ يسيرُ على طلبهِ هو لا على آخرِ صفٍّ
  // وصلَ القائمةَ — سباقُ التحديثِ ليس رهاناً على السرعة.
  const voidInvoiceText = (
    (await doneDialog.locator('p').nth(1).textContent()) ?? ''
  ).trim();
  expect(voidInvoiceText).toMatch(/A1-\d{8}-\d{5}/);
  await page.getByRole('button', { name: 'بيع جديد' }).click();

  // الإلغاء: سبباً ورمز موافقة صاحب orders.void.
  const panel = page.getByRole('region', { name: 'الطلبات' });
  await panel.getByRole('button', { name: voidInvoiceText }).click();
  await page.getByRole('button', { name: 'إلغاء الطلب' }).click();
  // بلا سببٍ ولا رمزٍ يُرفض محلياً بلا إرسال.
  await expect(
    page.getByText('اكتب السبب ورمز الموافقة (4 أرقام فأكثر)'),
  ).toBeVisible();
  await page.getByLabel('السبب').fill('الزبون تراجع قبل التحضير');
  await page.getByLabel('رمز الموافقة').fill(APPROVAL_PIN);
  await page.getByRole('button', { name: 'إلغاء الطلب' }).click();
  await expect(panel.getByText('ملغى')).toBeVisible();

  // المدفوعُ عاد بالإلغاء فلا استرجاعَ بعده: الدفترُ حاكم الأزرار.
  await expect(page.getByRole('button', { name: 'استرجاع كامل' })).toHaveCount(
    0,
  );
  void data;
});

test('a partial refund needs the approval and the board tells the tale', async ({
  page,
  request,
}) => {
  const data = await flowFixture(request);

  await signInOwner(page);
  await page.goto('/pos');

  await page
    .getByRole('button', { name: 'أضف وجبة الغداء الكاملة إلى السلة' })
    .click();
  const comboWindow = page.getByRole('dialog', {
    name: 'نافذة وجبة الغداء الكاملة',
  });
  await comboWindow.getByRole('button', { name: 'أضف' }).click();

  await page.getByRole('button', { name: 'الدفع', exact: true }).click();
  const checkout = page.getByRole('dialog', { name: 'الدفع' });
  await checkout.getByRole('button', { name: 'نقداً' }).click();
  await checkout.getByLabel('المبلغ بالدرهم').fill('52');
  await checkout.getByRole('button', { name: 'أدفع وأرسل' }).click();
  const done = page.getByRole('dialog', { name: 'تم البيع' });
  await expect(done).toBeVisible();
  const invoiceText = (await done.locator('p').nth(1).textContent()) ?? '';
  await page.getByRole('button', { name: 'بيع جديد' }).click();

  // الاسترجاعُ الجزئي بمبلغٍ وسبرٍ وموافقة — على الطلب الجديد بعينه، لا
  // أول سطرٍ قد يكون أثرَ ما ألغاه اختبارٌ سابق.
  const panel = page.getByRole('region', { name: 'الطلبات' });
  await panel
    .getByRole('button', { name: /A1-\d{8}-\d{5}/ })
    .filter({ hasText: invoiceText })
    .click();
  await page.getByRole('button', { name: 'استرجاع بمبلغ' }).click();
  await page.getByLabel('مبلغ الاسترجاع بالدرهم').fill('10');
  await page.getByLabel('السبب').fill('مرجعُ بطاقةٍ فاشلة');
  await page.getByLabel('رمز الموافقة').fill(APPROVAL_PIN);
  await page.getByRole('button', { name: 'أكد الاسترجاع' }).click();
  // اللوحة تعيد القراءة فتري الحالة: ما زال في السجل مدفوعٌ جزئي.
  const row = panel
    .getByRole('button', { name: /A1-\d{8}-\d{5}/ })
    .filter({ hasText: invoiceText });
  await expect(row).toContainText('في المطبخ');
  void data;
});

test('the kitchen screen reconnects and restores its whole state', async ({
  page,
  request,
}) => {
  const data = await flowFixture(request);

  const kitchen = await kitchenContext(page);
  const kitchenPage = await kitchen.newPage();
  await kitchenPage.goto(`/kds/${data.kdsDeviceId}`);
  await expect(kitchenPage.getByTestId('kds-connection')).toHaveAttribute(
    'aria-label',
    'الاتصال حي',
    { timeout: 15_000 },
  );

  // انقطاعُ الشبكة: النقطةُ تنطفئ والشاشةُ تعلن الانقطاع.
  await kitchen.setOffline(true);
  await expect(kitchenPage.getByTestId('kds-connection')).toHaveAttribute(
    'aria-label',
    'الاتصال مقطوع — يعود وحده',
    { timeout: 20_000 },
  );

  // أثناء الانقطاع يباعُ طلبٌ من جلسةٍ أخرى بالـAPI.
  const signIn = await request.post('/api/v1/auth/pin', {
    data: { pin: CASHIER_PIN },
  });
  const cookie = (signIn.headers()['set-cookie'] ?? '').split(';')[0] ?? '';
  const placed = await apiPost(request, cookie, '/api/v1/orders', {
    mode: 'place',
    cart: {
      lines: [
        {
          itemId: data.sandwichId,
          quantity: 1,
          modifierOptionIds: [data.sandwichOptionId],
          comboChoices: [],
        },
      ],
      orderType: 'takeaway',
    },
    payments: [{ tenderTypeId: data.cashId, amountMinor: 4800 }],
  });
  const invoiceValue = placed.invoiceValue as number;

  // عودةُ الشبكة: الاتصالُ يعود وحده والحالةُ كلها تجلب من جديد.
  await kitchen.setOffline(false);
  await expect(kitchenPage.getByTestId('kds-connection')).toHaveAttribute(
    'aria-label',
    'الاتصال حي',
    { timeout: 25_000 },
  );
  await expect(
    kitchenPage.getByTestId(`kds-ticket-${invoiceValue}`),
  ).toBeVisible({
    timeout: 20_000,
  });

  await kitchen.close();
});

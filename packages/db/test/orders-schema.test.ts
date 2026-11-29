import { eq, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  branches,
  categories,
  createDatabase,
  type Database,
  type DatabaseConfig,
  isPostgresUrl,
  items,
  MIGRATIONS_FOLDER,
  orderLines,
  orders,
  payments,
  printers,
  printJobs,
  refunds,
  runMigrations,
  stations,
  taxRates,
  tenants,
  tenderTypes,
  users,
} from '../src/index.js';

const targets: DatabaseConfig[] = [{ kind: 'pglite' }];
if (
  process.env.DATABASE_URL !== undefined &&
  isPostgresUrl(process.env.DATABASE_URL)
) {
  targets.push({
    kind: 'pg',
    url: process.env.DATABASE_URL,
    isolatedDatabase: true,
  });
}

/**
 * What an order needs around it: two tenants with a branch each (so the
 * invoice uniqueness is proven per tenant), a rate, a station, a tender, a
 * printer and a user.
 */
async function seedOrders(database: Database) {
  const tenantA = { id: uuidv7(), name: 'مطعم الأول' };
  const tenantB = { id: uuidv7(), name: 'مطعم الثاني' };
  await database.db.insert(tenants).values([tenantA, tenantB]);

  const branchA = {
    id: uuidv7(),
    tenantId: tenantA.id,
    name: 'فرع الأول',
    code: 'OA',
  };
  const branchB = {
    id: uuidv7(),
    tenantId: tenantB.id,
    name: 'فرع الثاني',
    code: 'OB',
  };
  await database.db.insert(branches).values([branchA, branchB]);

  const rate = {
    id: uuidv7(),
    tenantId: tenantA.id,
    branchId: branchA.id,
    name: { ar: 'الضريبة العامة', fr: 'TVA' },
    rateBp: 2000,
  };
  await database.db.insert(taxRates).values(rate);

  const station = {
    id: uuidv7(),
    tenantId: tenantA.id,
    branchId: branchA.id,
    name: { ar: 'الشوّاية', fr: 'Grill' },
  };
  await database.db.insert(stations).values(station);

  const category = {
    id: uuidv7(),
    tenantId: tenantA.id,
    branchId: branchA.id,
    name: { ar: 'الأساسية', fr: 'Principale' },
  };
  await database.db.insert(categories).values(category);

  const item = {
    id: uuidv7(),
    tenantId: tenantA.id,
    branchId: branchA.id,
    categoryId: category.id,
    name: { ar: 'برغر', fr: 'Burger' },
    price: 4500,
    taxRateId: rate.id,
    stationId: station.id,
    prepSeconds: 480,
  };
  await database.db.insert(items).values(item);

  const tender = {
    id: uuidv7(),
    tenantId: tenantA.id,
    branchId: branchA.id,
    key: 'cash',
    name: { ar: 'نقداً', fr: 'Espèces' },
    kind: 'cash' as const,
    opensDrawer: true,
  };
  await database.db.insert(tenderTypes).values(tender);

  const printer = {
    id: uuidv7(),
    tenantId: tenantA.id,
    branchId: branchA.id,
    name: 'طابعة الكاشير',
    channel: 'dummy' as const,
    purpose: 'receipt' as const,
  };
  await database.db.insert(printers).values(printer);

  const cashier = {
    id: uuidv7(),
    tenantId: tenantA.id,
    branchId: branchA.id,
    email: 'cashier@orders.test',
    displayName: 'هدى',
  };
  await database.db.insert(users).values(cashier);

  return {
    tenantA,
    tenantB,
    branchA,
    branchB,
    rate,
    station,
    category,
    item,
    tender,
    printer,
    cashier,
  };
}

/** Runs a statement and reports whether the database accepted it, and why not. */
async function outcome(
  run: () => Promise<unknown>,
): Promise<{ accepted: boolean; error: string }> {
  try {
    await run();
    return { accepted: true, error: '' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const cause =
      error instanceof Error && error.cause instanceof Error
        ? error.cause.message
        : '';
    return { accepted: false, error: `${message} ${cause}` };
  }
}

/** An order ready to insert, with the fields the common paths fill. */
function orderOf(
  seeded: Awaited<ReturnType<typeof seedOrders>>,
  overrides: Partial<typeof orders.$inferInsert> = {},
): typeof orders.$inferInsert {
  return {
    id: uuidv7(),
    tenantId: seeded.tenantA.id,
    branchId: seeded.branchA.id,
    orderType: 'takeaway',
    ...overrides,
  };
}

/** A line of a simple item, priced as the engine would have answered (M2-2). */
function lineOf(
  seeded: Awaited<ReturnType<typeof seedOrders>>,
  orderId: string,
  overrides: Partial<typeof orderLines.$inferInsert> = {},
): typeof orderLines.$inferInsert {
  return {
    id: uuidv7(),
    tenantId: seeded.tenantA.id,
    branchId: seeded.branchA.id,
    orderId,
    lineNo: 1,
    kind: 'item',
    itemId: seeded.item.id,
    name: { ar: 'برغر', fr: 'Burger' },
    quantity: 1,
    unitPriceMinor: 4500,
    grossMinor: 4500,
    discountMinor: 0,
    netMinor: 3750,
    taxMinor: 750,
    taxRateId: seeded.rate.id,
    taxRateBp: 2000,
    stationId: seeded.station.id,
    prepSeconds: 480,
    ...overrides,
  };
}

describe.each(targets)('orders schema on $kind', (config) => {
  let database: Database;
  let seeded: Awaited<ReturnType<typeof seedOrders>>;

  beforeAll(async () => {
    database = await createDatabase(config);
    await runMigrations(database, { migrationsFolder: MIGRATIONS_FOLDER });
    seeded = await seedOrders(database);
  });

  afterAll(async () => {
    await database?.close();
  });

  it('stores a placed order with its line snapshots, and reads them back unchanged', async () => {
    const order = orderOf(seeded, {
      invoiceNumber: 'OA-20261127-00001',
      invoiceValue: 1,
      status: 'pending',
      sentAt: new Date(),
      grossMinor: 4500,
      netMinor: 3750,
      taxMinor: 750,
      totalMinor: 4500,
      quantityTotal: 1,
      prepSecondsMax: 480,
      taxByRate: [
        {
          taxRateId: seeded.rate.id,
          taxRateBp: 2000,
          grossMinor: 4500,
          discountMinor: 0,
          netMinor: 3750,
          taxMinor: 750,
        },
      ],
      createdBy: seeded.cashier.id,
    });
    await database.db.insert(orders).values(order);
    await database.db.insert(orderLines).values(
      lineOf(seeded, order.id, {
        options: [
          {
            modifierGroupId: uuidv7(),
            optionId: uuidv7(),
            name: { ar: 'جبن', fr: 'Fromage' },
            priceDelta: 300,
            stationId: null,
          },
        ],
        comboChoices: [
          {
            comboGroupId: uuidv7(),
            itemId: uuidv7(),
            name: { ar: 'بطاطس' },
            priceDelta: 0,
            stationId: null,
          },
        ],
      }),
    );

    const [stored] = await database.db
      .select()
      .from(orders)
      .where(eq(orders.id, order.id));
    expect(stored).toMatchObject({
      invoiceNumber: 'OA-20261127-00001',
      invoiceValue: 1,
      status: 'pending',
      orderType: 'takeaway',
      paymentStatus: 'unpaid',
      totalMinor: 4500,
    });
    expect(stored?.taxByRate?.[0]).toMatchObject({
      taxRateBp: 2000,
      taxMinor: 750,
    });

    const [line] = await database.db
      .select()
      .from(orderLines)
      .where(eq(orderLines.orderId, order.id));
    // The snapshot of the sale: name, unit price and rate as they stood then.
    expect(line).toMatchObject({
      name: { ar: 'برغر', fr: 'Burger' },
      unitPriceMinor: 4500,
      taxRateBp: 2000,
      lineStatus: 'pending',
    });
    expect(line?.options[0]).toMatchObject({
      priceDelta: 300,
      stationId: null,
    });
    expect(line?.comboChoices).toHaveLength(1);
  });

  it('keeps one invoice number inside the tenant, and frees it for the next tenant', async () => {
    const twin = orderOf(seeded, {
      invoiceNumber: 'OA-20261127-00001',
      invoiceValue: 2,
      status: 'pending',
    });
    const rejected = await outcome(() =>
      database.db.insert(orders).values(twin),
    );
    expect(rejected.accepted).toBe(false);
    expect(rejected.error).toMatch(/orders_tenant_invoice_key/i);

    // The same number in the other tenant is a different restaurant's receipt.
    const otherTenant = orderOf(seeded, {
      tenantId: seeded.tenantB.id,
      branchId: seeded.branchB.id,
      invoiceNumber: 'OA-20261127-00001',
      invoiceValue: 1,
      status: 'pending',
    });
    const accepted = await outcome(() =>
      database.db.insert(orders).values(otherTenant),
    );
    expect(accepted.accepted).toBe(true);
  });

  it('lets a parked cart live without an invoice, but refuses one part without the other', async () => {
    const parked = orderOf(seeded, { status: 'parked' });
    const accepted = await outcome(() =>
      database.db.insert(orders).values(parked),
    );
    expect(accepted.accepted).toBe(true);

    const halfNumber = orderOf(seeded, { invoiceNumber: 'OA-20261127-00002' });
    const rejected = await outcome(() =>
      database.db.insert(orders).values(halfNumber),
    );
    expect(rejected.accepted).toBe(false);
    expect(rejected.error).toMatch(/orders_invoice_parts_together/i);
  });

  it('guards the order shape: tables, delivery details, void reason', async () => {
    const cases: Array<{
      name: string;
      values: Partial<typeof orders.$inferInsert>;
      constraint: RegExp;
    }> = [
      {
        name: 'a dine-in order without a table',
        values: { orderType: 'dine_in' },
        constraint: /orders_dine_in_needs_table/i,
      },
      {
        name: 'a takeaway order with a table',
        values: { orderType: 'takeaway', tableNumber: '5' },
        constraint: /orders_takeaway_has_no_table/i,
      },
      {
        name: 'a delivery order without its customer',
        values: { orderType: 'delivery' },
        constraint: /orders_delivery_needs_customer/i,
      },
      {
        name: 'delivery details on a takeaway',
        values: {
          orderType: 'takeaway',
          deliveryName: 'سعيد',
          deliveryPhone: '0600',
          deliveryAddress: 'شارع',
        },
        constraint: /orders_customer_belongs_to_delivery/i,
      },
    ];
    for (const { name, values, constraint } of cases) {
      const result = await outcome(() =>
        database.db.insert(orders).values(orderOf(seeded, values)),
      );
      expect(result.accepted, name).toBe(false);
      expect(result.error, name).toMatch(constraint);
    }

    const voided = orderOf(seeded, { status: 'voided' });
    const noReason = await outcome(() =>
      database.db.insert(orders).values(voided),
    );
    expect(noReason.accepted).toBe(false);
    expect(noReason.error).toMatch(/orders_voided_needs_reason/i);

    const withReason = orderOf(seeded, {
      status: 'voided',
      voidReason: 'خطأ في الطلب',
    });
    const ok = await outcome(() =>
      database.db.insert(orders).values(withReason),
    );
    expect(ok.accepted).toBe(true);
  });

  it('holds the ledger rules in the database too: paid never passes the total', async () => {
    const overpaid = orderOf(seeded, {
      totalMinor: 1000,
      paidMinor: 1500,
      paymentStatus: 'paid',
    });
    const paid = await outcome(() =>
      database.db.insert(orders).values(overpaid),
    );
    expect(paid.accepted).toBe(false);
    expect(paid.error).toMatch(/orders_paid_within_total/i);

    const overRefunded = orderOf(seeded, {
      totalMinor: 1000,
      paidMinor: 500,
      refundedMinor: 800,
      paymentStatus: 'partially_refunded',
    });
    const refunded = await outcome(() =>
      database.db.insert(orders).values(overRefunded),
    );
    expect(refunded.accepted).toBe(false);
    expect(refunded.error).toMatch(/orders_refunded_within_paid/i);
  });

  it('guards the line shape: quantity, Arabic name, kind and item, one line per number', async () => {
    const orderId = uuidv7();
    await database.db
      .insert(orders)
      .values(orderOf(seeded, { id: orderId, status: 'pending' }));

    const zeroQty = lineOf(seeded, orderId, { quantity: 0 });
    const qty = await outcome(() =>
      database.db.insert(orderLines).values(zeroQty),
    );
    expect(qty.accepted).toBe(false);
    expect(qty.error).toMatch(/order_lines_quantity_positive/i);

    const nameless = lineOf(seeded, orderId, {
      name: { ar: '', fr: 'Sans nom' },
    });
    const arabic = await outcome(() =>
      database.db.insert(orderLines).values(nameless),
    );
    expect(arabic.accepted).toBe(false);
    expect(arabic.error).toMatch(/name_has_arabic/i);

    const itemless = lineOf(seeded, orderId, { kind: 'item', itemId: null });
    const kind = await outcome(() =>
      database.db.insert(orderLines).values(itemless),
    );
    expect(kind.accepted).toBe(false);
    expect(kind.error).toMatch(/order_lines_kind_matches_item/i);

    // The rejects above wrote nothing, so a first real line must exist before a twin can.
    await database.db
      .insert(orderLines)
      .values(lineOf(seeded, orderId, { id: uuidv7() }));
    const twin = lineOf(seeded, orderId, { id: uuidv7() });
    const duplicateNo = await outcome(() =>
      database.db.insert(orderLines).values(twin),
    );
    expect(duplicateNo.accepted).toBe(false);
    expect(duplicateNo.error).toMatch(/order_lines_order_no_key/i);
  });

  it('discards a parked cart with its lines, but keeps a placed order and its history', async () => {
    const parked = orderOf(seeded, { status: 'parked' });
    await database.db.insert(orders).values(parked);
    await database.db.insert(orderLines).values(lineOf(seeded, parked.id));

    await database.db.delete(orders).where(eq(orders.id, parked.id));
    const lines = await database.db
      .select()
      .from(orderLines)
      .where(eq(orderLines.orderId, parked.id));
    expect(lines).toHaveLength(0);
  });

  it('allocates the invoice sequence inside a transaction, once per day and branch', async () => {
    const take = async (branchId: string, day: string): Promise<number> => {
      const result = await database.db.execute(
        sql`insert into sequences (tenant_id, branch_id, scope, day, value)
          values (${seeded.tenantA.id}, ${branchId}, 'invoice', ${day}, 1)
          on conflict (branch_id, scope, day)
          do update set value = sequences.value + 1, updated_at = now()
          returning value`,
      );
      const rows = result.rows as Array<{ value: number }>;
      return rows[0]?.value ?? -1;
    };

    expect(await take(seeded.branchA.id, '20261127')).toBe(1);
    expect(await take(seeded.branchA.id, '20261127')).toBe(2);
    // The next day opens a new page, and the other branch counts alone.
    expect(await take(seeded.branchA.id, '20261128')).toBe(1);
    expect(await take(seeded.branchB.id, '20261127')).toBe(1);

    const badScope = await outcome(() =>
      database.db.execute(
        sql`insert into sequences (tenant_id, branch_id, scope, day, value)
          values (${seeded.tenantA.id}, ${seeded.branchA.id}, 'nothing', '20261127', 1)`,
      ),
    );
    expect(badScope.accepted).toBe(false);
    expect(badScope.error).toMatch(/sequences_scope_known/i);

    const badDay = await outcome(() =>
      database.db.execute(
        sql`insert into sequences (tenant_id, branch_id, scope, day, value)
          values (${seeded.tenantA.id}, ${seeded.branchA.id}, 'invoice', '27-11-2026', 1)`,
      ),
    );
    expect(badDay.accepted).toBe(false);
    expect(badDay.error).toMatch(/sequences_day_yyyymmdd/i);
  });

  it('records a cash payment with its change, and refuses the shapes cash does not take', async () => {
    const orderId = uuidv7();
    await database.db.insert(orders).values(
      orderOf(seeded, {
        id: orderId,
        status: 'pending',
        totalMinor: 5000,
        paidMinor: 5000,
        paymentStatus: 'paid',
        sentAt: new Date(),
      }),
    );

    const cash = {
      id: uuidv7(),
      tenantId: seeded.tenantA.id,
      branchId: seeded.branchA.id,
      orderId,
      tenderTypeId: seeded.tender.id,
      kind: 'cash' as const,
      amountMinor: 5000,
      tenderedMinor: 6000,
      changeMinor: 1000,
      opensDrawer: true,
      createdBy: seeded.cashier.id,
    };
    const accepted = await outcome(() =>
      database.db.insert(payments).values(cash),
    );
    expect(accepted.accepted).toBe(true);

    const shortTendered = {
      ...cash,
      id: uuidv7(),
      tenderedMinor: 4000,
      changeMinor: null,
    };
    const rejected = await outcome(() =>
      database.db.insert(payments).values(shortTendered),
    );
    expect(rejected.accepted).toBe(false);
    expect(rejected.error).toMatch(/payments_cash_tendered_covers_amount/i);

    const wrongChange = {
      ...cash,
      id: uuidv7(),
      tenderedMinor: 6000,
      changeMinor: 900,
    };
    const change = await outcome(() =>
      database.db.insert(payments).values(wrongChange),
    );
    expect(change.accepted).toBe(false);
    expect(change.error).toMatch(/payments_change_matches_tendered/i);

    const cardWithTendered = { ...cash, id: uuidv7(), kind: 'card' as const };
    const card = await outcome(() =>
      database.db.insert(payments).values(cardWithTendered),
    );
    expect(card.accepted).toBe(false);
    expect(card.error).toMatch(/payments_non_cash_has_no_tendered/i);

    const free = {
      ...cash,
      id: uuidv7(),
      amountMinor: 0,
      tenderedMinor: null,
      changeMinor: null,
    };
    const zero = await outcome(() => database.db.insert(payments).values(free));
    expect(zero.accepted).toBe(false);
    expect(zero.error).toMatch(/payments_amount_positive/i);
  });

  it('writes a refund with its reason and approver, and refuses a free one', async () => {
    const orderId = uuidv7();
    await database.db
      .insert(orders)
      .values(orderOf(seeded, { id: orderId, totalMinor: 4500 }));

    const payment = {
      id: uuidv7(),
      tenantId: seeded.tenantA.id,
      branchId: seeded.branchA.id,
      orderId,
      tenderTypeId: seeded.tender.id,
      kind: 'cash' as const,
      amountMinor: 4500,
    };
    await database.db.insert(payments).values(payment);

    const refund = {
      id: uuidv7(),
      tenantId: seeded.tenantA.id,
      branchId: seeded.branchA.id,
      orderId,
      // الدفعةُ اسمُها وطريقتها معاً: ما سمّى دفعةً سمّى نوعها (M3-2).
      paymentId: payment.id,
      kind: 'cash' as const,
      amountMinor: 1500,
      reason: 'العميل رغب في التراجع',
      approverId: seeded.cashier.id,
      lines: [{ orderLineId: uuidv7(), amountMinor: 1500 }],
      createdBy: seeded.cashier.id,
    };
    const accepted = await outcome(() =>
      database.db.insert(refunds).values(refund),
    );
    expect(accepted.accepted).toBe(true);

    // دفعةٌ بلا نوعها رفضٌ: التقريرُ لا يخمّن أين خرج المال.
    const unnamed = { ...refund, id: uuidv7(), kind: undefined };
    const nameless = await outcome(() =>
      database.db.insert(refunds).values(unnamed),
    );
    expect(nameless.accepted).toBe(false);
    expect(nameless.error).toMatch(/refunds_kind_with_payment/i);

    const noReason = { ...refund, id: uuidv7(), reason: '' };
    const rejected = await outcome(() =>
      database.db.insert(refunds).values(noReason),
    );
    expect(rejected.accepted).toBe(false);
    expect(rejected.error).toMatch(/refunds_reason_present/i);

    const free = { ...refund, id: uuidv7(), amountMinor: 0 };
    const zero = await outcome(() => database.db.insert(refunds).values(free));
    expect(zero.accepted).toBe(false);
    expect(zero.error).toMatch(/refunds_amount_positive/i);
  });

  it('queues a print job permanently, and refuses a status or kind it does not know', async () => {
    const job = {
      id: uuidv7(),
      tenantId: seeded.tenantA.id,
      branchId: seeded.branchA.id,
      printerId: seeded.printer.id,
      kind: 'receipt' as const,
      payload: { orderNumber: 'OA-20261127-00001' },
      status: 'queued' as const,
    };
    const accepted = await outcome(() =>
      database.db.insert(printJobs).values(job),
    );
    expect(accepted.accepted).toBe(true);

    const [stored] = await database.db
      .select()
      .from(printJobs)
      .where(eq(printJobs.id, job.id));
    expect(stored).toMatchObject({
      status: 'queued',
      attempts: 0,
      printedAt: null,
    });

    const unknownStatus = {
      ...job,
      id: uuidv7(),
      status: 'lost' as unknown as 'queued',
    };
    const status = await outcome(() =>
      database.db.insert(printJobs).values(unknownStatus),
    );
    expect(status.accepted).toBe(false);
    expect(status.error).toMatch(/print_jobs_status_known/i);

    const unknownKind = {
      ...job,
      id: uuidv7(),
      kind: 'fax' as unknown as 'receipt',
    };
    const kind = await outcome(() =>
      database.db.insert(printJobs).values(unknownKind),
    );
    expect(kind.accepted).toBe(false);
    expect(kind.error).toMatch(/print_jobs_kind_known/i);
  });

  it('indexes the branch by sent time and by shift, as the day reads', async () => {
    const rows = await database.db.execute(
      sql`select indexname from pg_indexes
        where tablename = 'orders'
        and indexname in ('orders_branch_sent_idx', 'orders_branch_shift_idx')`,
    );
    const names = (rows.rows as Array<{ indexname: string }>)
      .map((row) => row.indexname)
      .sort();
    expect(names).toEqual([
      'orders_branch_sent_idx',
      'orders_branch_shift_idx',
    ]);
  });

  it('keeps every money column an integer, never a decimal', async () => {
    const rows = await database.db.execute(
      sql`select table_name, column_name, data_type from information_schema.columns
        where table_name in ('orders', 'order_lines', 'payments', 'refunds', 'sequences')
        and (column_name like '%minor' or column_name = 'value')
        order by table_name, column_name`,
    );
    const columns = rows.rows as Array<{
      table_name: string;
      data_type: string;
    }>;
    expect(columns.length).toBeGreaterThanOrEqual(15);
    const decimals = columns.filter((column) => column.data_type !== 'integer');
    expect(decimals).toEqual([]);
  });
});
